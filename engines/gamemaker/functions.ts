import { type GmlToken, tokenize } from './gml';

/** A parameter or a `var`, `static` or `catch` variable of a function or of the code outside the functions. */
interface Local {
    /** The first name that declares the variable. */
    token: GmlToken;
    kind: 'parameter' | 'local';
    /** The part of the text that declares the variable, on 1 line, like `var total = 5`. */
    declaration: string;
    /** The variable's other names, also the ones before the declaration. */
    uses: GmlToken[];
}

/** A function in a GML text, or the code outside the functions. */
export interface GmlFunction {
    /** The function around this function, or the code outside the functions. `null` for that code itself. */
    outer: GmlFunction | null;
    /** The name after `function`, or the variable or the struct member that gets the function as its value. */
    name: GmlToken | undefined;
    /** Whether the name is after `function`. */
    isDeclared: boolean;
    /** The start of the declaration in the text, which is before `function` for a variable or a struct member. */
    start: number;
    /** The end of the declaration, before the function's code. */
    end: number;
    /** Name -> the function's own variable, without a `static` function. */
    locals: Map<string, Local>;
    /** Name -> the function in the function's code that the code can call by the name, or `null` for 2 functions. */
    functions: Map<string, GmlFunction | null>;
    /** Whether the function is inside a function without a name after `function`. */
    isInUnnamed: boolean;
    /** Whether the function runs for another instance or struct than the code around it, like a constructor. */
    hasOtherSelf: boolean;
}

/** A name in a GML text that can be the use of a function or an asset. */
export interface UsedName {
    token: GmlToken;
    /** The innermost function around the name, or the code outside the functions. */
    owner: GmlFunction;
    /** Whether the name is in a struct or a `with`, whose code runs for another struct or instance than the owner. */
    hasOtherSelf: boolean;
}

/** The name of a global variable after `global.`. */
interface GlobalName {
    token: GmlToken;
    /** Whether the code sets the variable itself at the name and not only a part of its value. */
    isSet: boolean;
}

/** The functions, the variables, the used names and the strings of a GML text. */
interface GmlCode {
    /** The functions in the order of the text. */
    functions: GmlFunction[];
    locals: Local[];
    globalVariables: GlobalName[];
    names: UsedName[];
    /** The strings, with each part of a template string around its fields. */
    strings: GmlToken[];
}

/** The code between 2 brackets, the statement of a `with` without braces, or the whole text. */
interface Block {
    owner: GmlFunction;
    hasOtherSelf: boolean;
    /** The function whose parameters or code come next. */
    header?: GmlFunction;
    /** The keyword of the declaration that the block is in. */
    declaration?: 'catch' | 'parameters' | 'static' | 'var';
    /** The `var` or `static` variable whose value the block is in. */
    declared?: Local;
    /** Whether the next name is a name that the declaration adds. */
    isNameNext: boolean;
    /** Whether the code of a `with` comes next. */
    isWithNext: boolean;
    /** Whether the block is a statement without braces, which ends at its `;`. */
    isStatement?: boolean;
}

// the longest value of a variable or head of a function in a declaration, in UTF-16 code units
const maxShownLength = 100;

const assignmentSigns = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '??=']);
const countSigns = new Set(['++', '--']);

function isShown(part: string): boolean {
    return part !== '' && part.length <= maxShownLength && !part.includes('\n');
}

function createBlock(owner: GmlFunction, hasOtherSelf: boolean): Block {
    return { owner, hasOtherSelf, isNameNext: false, isWithNext: false };
}

// returns whether the `:` at the index is after a member's name in a struct and not in `a ? b : c` or a `case`
function isMemberSign(tokens: GmlToken[], index: number): boolean {
    return tokens[index]?.text === ':' && tokens[index - 1].type !== 'keyword' && ['{', ','].includes(tokens[index - 2]?.text);
}

// reads the function whose keyword is at the index and adds it to the function around it when that function's code can
// call it by a plain name
function readFunction(tokens: GmlToken[], index: number, { owner, hasOtherSelf, declaration }: Block): GmlFunction {
    const [before, sign, keyword, next] = [tokens[index - 2], tokens[index - 1], tokens[index], tokens[index + 1]];
    const isDeclared = next?.type === 'identifier';
    const isAssigned = !isDeclared && before?.type === 'identifier' && sign.text === '=';
    const isMember = !isDeclared && before?.type === 'identifier' && isMemberSign(tokens, index - 1);
    const name = isDeclared ? next : isAssigned || isMember ? before : undefined;
    const { start } = name && !isDeclared ? name : keyword;
    const created: GmlFunction = {
        outer: owner,
        name,
        isDeclared,
        start,
        end: start,
        locals: new Map(),
        functions: new Map(),
        isInUnnamed: owner.outer !== null && (!owner.isDeclared || owner.isInUnnamed),
        hasOtherSelf,
    };

    const isOfOther = tokens[index - 3]?.text === '.' && tokens[index - 4]?.text !== 'self';
    if (name && (isDeclared || (isAssigned && !isOfOther && declaration !== 'var'))) {
        owner.functions.set(name.text, owner.functions.has(name.text) ? null : created);
        if (declaration === 'static') {
            owner.locals.delete(name.text);
        }
    }

    return created;
}

// returns whether the name at the index isn't a function's declaration or a member of a struct or an instance
function canBeUse(tokens: GmlToken[], index: number): boolean {
    const before = tokens[index - 1]?.text;

    return before !== 'function' && before !== '.' && !isMemberSign(tokens, index + 1);
}

// returns whether the name at the index is the name of a global variable after `global.`
function isGlobalName(tokens: GmlToken[], index: number): boolean {
    return tokens[index - 1]?.text === '.' && tokens[index - 2]?.text === 'global' && tokens[index - 3]?.text !== '.';
}

// returns whether the code sets the global variable at the index and not only a part of its value, like in
// `global.scores[0] = 1` or `++global.stats.count`
function setsGlobal(tokens: GmlToken[], index: number): boolean {
    const next = tokens[index + 1]?.text ?? '';
    const isPartNext = ['.', '['].includes(next[0]);

    return assignmentSigns.has(next) || countSigns.has(next) || (!isPartNext && countSigns.has(tokens[index - 3]?.text));
}

/**
 * Reads the functions, the variables and the strings of a GML text and the names that can be a use of a function or an
 * asset.
 */
export function readFunctions(text: string, hasEscapes: boolean): GmlCode {
    const tokens = tokenize(text, hasEscapes).filter(({ type }) => type !== 'comment');
    const functions: GmlFunction[] = [];
    const globalVariables: GlobalName[] = [];
    // the names that can be a use of a variable too, each with whether it gets a value
    const usedNames: (UsedName & { isSet: boolean })[] = [];
    const outside: GmlFunction = {
        outer: null,
        name: undefined,
        isDeclared: false,
        start: 0,
        end: 0,
        locals: new Map(),
        functions: new Map(),
        isInUnnamed: false,
        hasOtherSelf: false,
    };
    // the blocks around the position, from the whole text to the innermost block
    const blocks = [createBlock(outside, false)];

    // opens the block of a bracket, which has the parameters or the code of a function when the function's name or
    // its parameters are before the bracket
    function openBlock(index: number, block: Block) {
        const { header } = block;
        const isBrace = tokens[index].text === '{';
        if (header && isBrace) {
            header.end = tokens[index - 1].start + tokens[index - 1].text.length;
            block.header = undefined;

            const head = text.slice(header.start, header.end);
            for (const local of isShown(head) ? header.locals.values() : []) {
                local.declaration = head;
            }

            blocks.push(createBlock(header, false));
        } else if (header) {
            // leaves out the arguments for the constructor that the function inherits from, like `: Shape(arg0)`
            const isParameters = [tokens[index - 1], tokens[index - 2]].some(token => token?.text === 'function');
            blocks.push({ ...createBlock(header, false), ...(isParameters && { declaration: 'parameters', isNameNext: true }) });
        } else {
            const isStruct = isBrace && isMemberSign(tokens, index + 2);
            const isCatch = tokens[index - 1]?.text === 'catch';
            const hasOtherSelf = block.hasOtherSelf || isStruct || (isBrace && block.isWithNext);
            blocks.push({ ...createBlock(block.owner, hasOtherSelf), ...(isCatch && { declaration: 'catch', isNameNext: true }) });
            block.isWithNext &&= !isBrace;
        }
    }

    // opens the block of the statement at the index when the statement is the code of a `with` without braces
    function openStatement(index: number, block: Block) {
        if (block.isWithNext && tokens[index]?.text !== '{') {
            block.isWithNext = false;
            blocks.push({ ...createBlock(block.owner, true), isStatement: true });
        }
    }

    // declares the name at the index as a variable, or adds a use to the variable that the code declares with the name
    // before it
    function declare(index: number, { owner, declaration }: Block): Local {
        const token = tokens[index];
        const declared = owner.locals.get(token.text);
        if (declared) {
            declared.uses.push(token);

            return declared;
        }

        const isParameter = declaration === 'parameters';
        const local: Local = {
            token,
            kind: isParameter ? 'parameter' : 'local',
            declaration: isParameter ? token.text : declaration === 'catch' ? `catch (${token.text})` : `${declaration} ${token.text}`,
            uses: [],
        };
        owner.locals.set(token.text, local);

        return local;
    }

    // adds the value to the declaration of the variable whose value ends before the token at the index
    function endValue(index: number, block: Block) {
        const { declared, declaration } = block;
        const last = tokens[index - 1];
        const value = declared && text.slice(declared.token.start, last.start + last.text.length);
        if (value && isShown(value)) {
            declared.declaration = `${declaration} ${value}`;
        }

        block.declared = undefined;
    }

    function readSymbol(index: number, block: Block) {
        const [sign] = tokens[index].text;
        if ('([{'.includes(sign)) {
            openBlock(index, block);
        } else if (')]}'.includes(sign) && blocks.length > 1) {
            blocks.pop();
            openStatement(index + 1, blocks.at(-1)!);
        } else if (sign === ',') {
            endValue(index, block);
            block.isNameNext = block.declaration !== undefined;
        } else if (sign === ';') {
            endValue(index, block);
            block.declaration = undefined;
            block.isNameNext = false;
            if (block.isStatement) {
                blocks.pop();
            }
        }
    }

    for (const [index, token] of tokens.entries()) {
        const block = blocks.at(-1)!;
        const { type, text: part } = token;

        if (type === 'symbol') {
            readSymbol(index, block);
        } else if (type === 'keyword' && part === 'function') {
            block.header = readFunction(tokens, index, block);
            functions.push(block.header);
        } else if (type === 'keyword' && (part === 'var' || part === 'static')) {
            block.declaration = part;
            block.isNameNext = true;
        } else if (type === 'keyword' && part === 'with') {
            block.isWithNext = true;
        } else if (type === 'identifier' && block.header && part === 'constructor') {
            block.header.hasOtherSelf = true;
        } else if (type === 'identifier' && block.isNameNext) {
            const local = declare(index, block);
            block.declared = local.token === token && local.kind === 'local' ? local : undefined;
            block.isNameNext = false;
        } else if (type === 'identifier' && isGlobalName(tokens, index)) {
            globalVariables.push({ token, isSet: setsGlobal(tokens, index) });
        } else if (type === 'identifier' && canBeUse(tokens, index)) {
            usedNames.push({ token, owner: block.owner, hasOtherSelf: block.hasOtherSelf, isSet: tokens[index + 1]?.text === '=' });
        }
    }

    // looks for each name's variable after the whole text because a `var` counts for the names before it too
    const names: UsedName[] = [];
    for (const { isSet, ...name } of usedNames) {
        const local = name.owner.locals.get(name.token.text);
        if (local) {
            local.uses.push(name.token);
        } else if (!isSet) {
            names.push(name);
        }
    }

    return {
        functions,
        locals: [outside, ...functions].flatMap(({ locals }) => [...locals.values()]),
        globalVariables,
        names,
        strings: tokens.filter(({ type }) => type === 'string'),
    };
}
