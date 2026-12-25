import { type Chunk, type Expression, type FunctionDeclaration, type Node, parse, type StringLiteral } from 'luaparse';
import type { ScriptFunction } from './document';
import { decodeEscapes } from './strings';

/** The name of a function and the place of the name's last part in the text. */
type FunctionName = Pick<ScriptFunction, 'name' | 'nameStart' | 'nameLength'>;

/** Parses a script and calls `onCreateNode` for each node of the script. */
type Parse = (onCreateNode?: (node: Node) => void) => Chunk;

// the most UTF-16 units of a script that the engine parses, because luaparse needs up to 190 MB of memory for 1 MB of
// text
const maxParsedLength = 2 * 1024 * 1024;

// the names of the errors for a text that isn't Lua and for expressions too deep for the stack, which are an
// `InternalError` in Firefox and a `RangeError` in the other browsers
const parseErrorNames = ['SyntaxError', 'RangeError', 'InternalError'];

// a string that a script can also write as a name after a dot, like `x` in `t["x"]`, with `goto` because it's a name in
// Lua 5.1 and LuaJIT
const namePattern =
    /^(?!(?:and|break|do|else|elseif|end|false|for|function|if|in|local|nil|not|or|repeat|return|then|true|until|while)$)[A-Za-z_]\w*$/;

// the names of a `local` statement with their attributes, like `local x <const>, y <close>`
const localNamesPattern = /\blocal(?:[\s,]+[\w\x80-\uffff]+(?:\s*<\s*(?:const|close)\s*>)?)+/g;

/** Reads a string between its quotes or brackets. */
export function readString({ raw, range }: StringLiteral): FunctionName {
    // the quote or the brackets, which are as long at the end of the string
    const [opening] = /^(?:["']|\[=*\[)/.exec(raw)!;
    const string = raw.slice(opening.length, -opening.length);

    return {
        name: opening.length > 1 ? string.replace(/^\n/, '') : decodeEscapes(string),
        nameStart: range[0] + opening.length,
        // a token can't cover a line end
        nameLength: string.includes('\n') ? 0 : string.length,
    };
}

// reads the last name of an expression, like `c` for `a.b.c` and `a.b["c"]`, or returns `undefined` for another part,
// like `list[1]`
function readLastName(expression: Expression): FunctionName | undefined {
    switch (expression.type) {
        case 'Identifier':
            return { name: expression.name, nameStart: expression.range[0], nameLength: expression.name.length };
        case 'MemberExpression':
            return readLastName(expression.identifier);
        case 'IndexExpression': {
            const key = expression.index.type === 'StringLiteral' ? readString(expression.index) : undefined;

            return key && namePattern.test(key.name) ? key : undefined;
        }
    }
}

// joins the names of an expression like `a.b.c`, or returns `undefined` for an expression with another part, like
// `list[1].b`
function joinNames(expression: Expression): string | undefined {
    const name = readLastName(expression)?.name;
    if (!name || !('base' in expression)) {
        return name;
    }

    const base = joinNames(expression.base);

    return base && `${base}.${name}`;
}

// reads the name that a function gets from the variable, the field or the table key for the function, or returns
// `undefined` for another place, like `list[1]`
function readName(place: Expression): FunctionName | undefined {
    if (place.type === 'StringLiteral') {
        return readString(place);
    }

    const last = readLastName(place);

    // only takes the last name after another expression, like `b` for `list[1].b`, because unluac-js does the same
    return last && { ...last, name: joinNames(place) ?? last.name };
}

/**
 * Finds the first `)` or `do` from a place between 2 parts of a script on, like after a function's last parameter, and
 * skips the comments before it.
 */
export function findKeyword(text: string, keyword: ')' | 'do', start: number): number {
    const parts = /--(?:\[(=*)\[[^]*?\]\1\]|[^\n]*)|\)|do/g;
    parts.lastIndex = start;
    let part = parts.exec(text)!;
    while (part[0] !== keyword) {
        part = parts.exec(text)!;
    }

    return part.index;
}

/** Finds the end of the parenthesis after a function's parameters. */
export function findParametersEnd(text: string, { range, identifier, parameters }: FunctionDeclaration): number {
    return findKeyword(text, ')', (parameters.at(-1) ?? identifier)?.range[1] ?? range[0]) + 1;
}

/**
 * Reads a script with `read`, which parses the script as LuaJIT and in a second call as Lua 5.3 for `//` and the
 * bitwise operators. Returns `undefined` for a script that doesn't parse, has expressions too deep for the stack or is
 * longer than `maxParsedLength`.
 */
export function readSyntax<Value>(text: string, read: (parseText: Parse) => Value): Value | undefined {
    if (text.length > maxParsedLength) {
        return undefined;
    }

    const source = text
        // blanks a first line that starts with `#`, which Lua skips, because luaparse only skips one that starts with
        // `#!`
        .replace(/^#[^\n]*/, line => ' '.repeat(line.length))
        // blanks the attributes of locals because luaparse can't read them
        .replace(localNamesPattern, names => names.replace(/<[^>]*>/g, attribute => ' '.repeat(attribute.length)));

    for (const luaVersion of ['LuaJIT', '5.3'] as const) {
        try {
            return read(onCreateNode => parse(source, { luaVersion, extendedIdentifiers: true, comments: false, ranges: true, onCreateNode }));
        } catch (error) {
            if (!(error instanceof Error && parseErrorNames.includes(error.name))) {
                throw error;
            }
        }
    }

    return undefined;
}

// parses a script and returns the functions at a name in any order and without the functions around them
function findFunctions(text: string, parseText: Parse): ScriptFunction[] {
    const functions: ScriptFunction[] = [];

    function add(start: number, place: Expression | null | undefined, value: Expression) {
        if (value.type !== 'FunctionDeclaration' || !place) {
            return;
        }

        const found = readName(place);
        // skips an empty table key because a row needs a name
        if (found?.name) {
            const parametersEnd = findParametersEnd(text, value);
            functions.push({ ...found, start, parametersEnd, end: value.range[1], parent: -1, sourceStart: 0, sourceEnd: 0 });
        }
    }

    // reads the nodes while luaparse creates them because a walk through the whole tree could overflow the stack
    function onCreateNode(node: Node) {
        switch (node.type) {
            case 'FunctionDeclaration':
                add(node.range[0], node.identifier, node);
                break;
            case 'LocalStatement':
            case 'AssignmentStatement':
                // starts the declaration of a later function at `function` because the functions before it are between
                // its name and its `function`
                node.init.forEach((value, index) => add(index === 0 ? node.range[0] : value.range[0], node.variables[index], value));
                break;
            case 'TableKey':
                // skips a key like `[name]` because its value is only known when the script runs
                add(node.range[0], node.key.type === 'StringLiteral' ? node.key : null, node.value);
                break;
            case 'TableKeyString':
                add(node.range[0], node.key, node.value);
        }
    }

    parseText(onCreateNode);

    return functions;
}

/**
 * Lists the functions with a name in plain source in the order of the text, and writes each name like unluac-js does,
 * for example `Shape.area` for `function Shape:area()`. Returns an empty list for a script that `readSyntax`
 * can't read.
 */
export function listSourceFunctions(text: string): ScriptFunction[] {
    const functions = readSyntax(text, parseText => findFunctions(text, parseText)) ?? [];
    functions.sort((first, second) => first.parametersEnd - second.parametersEnd);

    for (const [index, listed] of functions.entries()) {
        // starts at the function before `listed`, then goes up past the functions that end before `listed`
        let parent = index - 1;
        while (parent >= 0 && functions[parent].end < listed.parametersEnd) {
            parent = functions[parent].parent;
        }

        listed.parent = parent;
    }

    return functions;
}
