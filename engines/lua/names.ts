import type { CallExpression, Chunk, Expression, FunctionDeclaration, Identifier, Node, Statement, StringCallExpression } from 'luaparse';
import { findKeyword, findParametersEnd, readString, readSyntax } from './syntax';

/** A local variable, a loop variable or a parameter in a script's text. */
export interface Local {
    name: string;
    kind: 'parameter' | 'local';
    /** The part of the text that declares the name, on 1 line, like `local width = 5`. */
    declaration: string;
    /** Whether the name gets a value where the script declares it, like a parameter and unlike `local width`. */
    hasValue: boolean;
    /** The start of the name where the script declares it. */
    start: number;
    /** The starts of the name's other places. */
    uses: number[];
}

/** A value that a script sets a path to. */
export type PathValue =
    /** A function with the index of its row. */
    | { kind: 'function'; row: number }
    /** The value of another path, like the one of `clamp` in `{ limit = clamp }`. */
    | { kind: 'path'; path: NamePath }
    /** The result of the script that `require` gets by a name. */
    | { kind: 'script'; name: string }
    /** Any other value, like a table or a number. */
    | { kind: 'other' };

/**
 * A name with the names before it, like `Timer.after`, which starts at a global, at a local, at a script's result or at
 * a call of `require` or `setmetatable`.
 */
export interface NamePath {
    /** The path that has the path as a field, or `null` for a start and for a name with a replacement character. */
    base: NamePath | null;
    /** The last name, or an empty text for a path without a base. */
    name: string;
    /**
     * The quoted names from the global on, like `"Timer""after"`, or `null` for a path from another start and for more
     * than `maxKeyLength` units.
     */
    globalKey: string | null;
    /** The value at each place that sets the path, like `function Timer.after()` or `Timer = { after = 1 }`. */
    values: PathValue[];
    /** The name of a field -> the path of the field. */
    fields: Map<string, NamePath>;
}

/** A place of a name or of a string without its quotes. */
export interface Place {
    start: number;
    length: number;
}

/** The names in a script's text. */
export interface Names {
    locals: Local[];
    /** Each global and field with the places of its last name that don't give it a value. A field is after its base. */
    paths: Map<NamePath, Place[]>;
    /** The names of the scripts that the script requires. */
    requires: (Place & { name: string })[];
    /** The path that gets the first value of the script's last statement when the statement is a `return`. */
    result: NamePath;
}

/** A function of Lua that returns a value that the engine follows. */
type FollowedFunction = 'require' | 'setmetatable';

/** The path that a name stands for at a place, without a local for a method's hidden parameter `self`. */
interface VisibleName {
    path: NamePath;
    local?: Local;
}

// the most UTF-16 units of a value or of a function's or loop's head in a declaration
const maxShownLength = 100;

// the most UTF-16 units of a `globalKey`, because the keys of a long path like `a.a.a` and of each path before it would
// take gigabytes
const maxKeyLength = 200;

function isShown(part: string): boolean {
    return part.length <= maxShownLength && !part.includes('\n');
}

// reads an expression with the parentheses around it, which luaparse leaves out of the expression's range
function readValue(text: string, { range: [start, end] }: Expression): string {
    const opening = /(?<=(\(\s*))/y;
    const closing = /\s*\)/y;

    for (;;) {
        opening.lastIndex = start;
        closing.lastIndex = end;
        const before = opening.exec(text);
        if (!before || !closing.test(text)) {
            return text.slice(start, end);
        }

        start -= before[1].length;
        end = closing.lastIndex;
    }
}

function createStart(...values: PathValue[]): NamePath {
    return { base: null, name: '', globalKey: null, values, fields: new Map() };
}

function findNames(text: string, chunk: Chunk, functionRows: Map<number, number>, followed: FollowedFunction[]): Names {
    const locals: Local[] = [];
    const paths = new Map<NamePath, Place[]>();
    const requires: Names['requires'] = [];
    const result = createStart();
    // the path that each global is a field of
    const globals = { ...createStart(), globalKey: '' };
    // name -> the local or the method's `self` that the name stands for at the visited place, or `undefined` for a
    // global
    const visible = new Map<string, VisibleName | undefined>();
    // the names that the declarations of the open blocks hid, with the last one at the end
    const hidden: [name: string, shown: VisibleName | undefined][] = [];

    function show(name: string, shown: VisibleName) {
        hidden.push([name, visible.get(name)]);
        visible.set(name, shown);
    }

    function findField(base: NamePath, name: string): NamePath {
        // adds a new path for each name with a replacement character because different bytes decode to the character
        if (name.includes('\ufffd')) {
            const path = createStart();
            paths.set(path, []);

            return path;
        }

        let path = base.fields.get(name);
        if (!path) {
            const globalKey = base.globalKey === null ? null : base.globalKey + JSON.stringify(name);
            path = { ...createStart(), base, name, globalKey: globalKey && globalKey.length <= maxKeyLength ? globalKey : null };
            paths.set(path, []);
            base.fields.set(name, path);
        }

        return path;
    }

    // finds the path of a field at 1 of its places and adds the place unless the field gets a value at the place
    function visitField(base: NamePath, name: string, start: number, length: number, getsValue: boolean): NamePath {
        const path = findField(base, name);
        if (!getsValue && length > 0) {
            paths.get(path)!.push({ start, length });
        }

        return path;
    }

    // declares a local that has the values of `path`
    function declare({ name, range }: Identifier, kind: Local['kind'], declaration: string, path: NamePath) {
        const local = { name, kind, declaration, hasValue: path.values.length > 0, start: range[0], uses: [] };
        locals.push(local);
        show(name, { path, local });
    }

    // declares a parameter or a loop variable
    function declareVariable(variable: Identifier, kind: Local['kind'], head: string) {
        declare(variable, kind, isShown(head) ? head : variable.name, createStart({ kind: 'other' }));
    }

    function isCallOf(name: FollowedFunction, { base }: CallExpression | StringCallExpression): boolean {
        return base.type === 'Identifier' && base.name === name && !visible.get(name) && followed.includes(name);
    }

    // visits a value and adds it to a path, with the fields of a table constructor as fields of the path
    function giveValue(path: NamePath, value: Expression | undefined) {
        if (value?.type === 'TableConstructorExpression') {
            path.values.push({ kind: 'other' });
            for (const field of value.fields) {
                if (field.type === 'TableKeyString') {
                    giveValue(findField(path, field.key.name), field.value);
                } else if (field.type === 'TableKey' && field.key.type === 'StringLiteral') {
                    giveValue(findField(path, readString(field.key).name), field.value);
                } else {
                    visit(field);
                }
            }
        } else if (value?.type === 'FunctionDeclaration') {
            path.values.push(visitFunction(value));
        } else if (value?.type === 'CallExpression' && isCallOf('setmetatable', value)) {
            // takes the first argument because `setmetatable` returns it
            visit(value.base);
            giveValues([path], value.arguments);
        } else {
            const source = value && visitPlace(value);
            path.values.push(source ? { kind: 'path', path: source } : { kind: 'other' });
        }
    }

    // gives each path the value at the same index, and visits the values without a path too
    function giveValues(targets: (NamePath | undefined)[], values: Expression[]) {
        for (const [index, path] of targets.entries()) {
            if (path) {
                giveValue(path, values[index]);
            } else if (index < values.length) {
                visit(values[index]);
            }
        }

        visitAll(values.slice(targets.length));
    }

    // visits the parts of a block and then ends the names that the block declares
    function visitBlock(visitParts: () => void) {
        const outerCount = hidden.length;
        visitParts();

        while (hidden.length > outerCount) {
            visible.set(...hidden.pop()!);
        }
    }

    function visitAll(nodes: Node[]) {
        for (const node of nodes) {
            visit(node);
        }
    }

    // visits a function and gives it to the path of its name when it has one
    function visitFunction(node: FunctionDeclaration): PathValue {
        const { identifier, isLocal, parameters, body } = node;
        const parametersEnd = findParametersEnd(text, node);
        const head = text.slice(node.range[0], parametersEnd);
        const row = functionRows.get(parametersEnd);
        const value: PathValue = row === undefined ? { kind: 'other' } : { kind: 'function', row };
        let methodTable: NamePath | undefined;
        if (isLocal) {
            const declared = identifier as Identifier;
            declare(declared, 'local', isShown(head) ? head : `local ${declared.name}`, createStart(value));
        } else if (identifier?.type === 'MemberExpression') {
            // always finds a path because a `function` statement only has names and no calls or indexes
            const table = visitPlace(identifier.base)!;
            findField(table, identifier.identifier.name).values.push(value);
            methodTable = identifier.indexer === ':' ? table : undefined;
        } else if (identifier) {
            visitPlace(identifier, true)?.values.push(value);
        }

        visitBlock(() => {
            if (methodTable) {
                show('self', { path: methodTable });
            }
            for (const parameter of parameters) {
                if (parameter.type === 'Identifier') {
                    declareVariable(parameter, 'parameter', head);
                }
            }

            visitAll(body);
        });

        return value;
    }

    function visitLoop(start: number, variables: Identifier[], expressions: Expression[], body: Statement[]) {
        visitAll(expressions);
        const head = text.slice(start, findKeyword(text, 'do', expressions.at(-1)!.range[1])).trimEnd();

        visitBlock(() => {
            for (const variable of variables) {
                declareVariable(variable, 'local', head);
            }

            visitAll(body);
        });
    }

    // visits an expression and adds its place to its path, or creates a path for a call that returns a value to follow.
    // Returns `undefined` for an expression with another part, like `list[1].x`
    function visitPlace(node: Expression, getsValue = false): NamePath | undefined {
        switch (node.type) {
            case 'Identifier': {
                const { name, range: [start] } = node;
                const shown = visible.get(name);
                if (!shown) {
                    return visitField(globals, name, start, name.length, getsValue);
                }

                shown.local?.uses.push(start);

                // ignores a value for a method's hidden `self` because the method's table doesn't get the value
                return getsValue && !shown.local ? undefined : shown.path;
            }
            case 'MemberExpression': {
                const { name, range: [start] } = node.identifier;
                const base = visitPlace(node.base);

                return base && visitField(base, name, start, name.length, getsValue);
            }
            case 'IndexExpression': {
                const base = visitPlace(node.base);
                if (node.index.type !== 'StringLiteral') {
                    visit(node.index);

                    return undefined;
                }

                const { name, nameStart, nameLength } = readString(node.index);

                return base && visitField(base, name, nameStart, nameLength, getsValue);
            }
            case 'StringCallExpression':
            case 'CallExpression':
                return visitCall(node);
            default:
                visit(node);

                return undefined;
        }
    }

    // visits a call and returns a path without a name that has the call's result, or `undefined` for a call of another
    // function than `require` and `setmetatable`
    function visitCall(node: CallExpression | StringCallExpression): NamePath | undefined {
        if (node.type === 'CallExpression' && isCallOf('setmetatable', node)) {
            const path = createStart();
            giveValue(path, node);

            return path;
        }

        const values = node.type === 'CallExpression' ? node.arguments : [node.argument];
        visit(node.base);
        visitAll(values);
        if (values.length !== 1 || values[0].type !== 'StringLiteral' || !isCallOf('require', node)) {
            return undefined;
        }

        const { name, nameStart: start, nameLength: length } = readString(values[0]);
        requires.push({ name, start, length });

        return createStart({ kind: 'script', name });
    }

    function visit(node: Node) {
        switch (node.type) {
            case 'Identifier':
            case 'MemberExpression':
            case 'IndexExpression':
            case 'StringCallExpression':
            case 'CallExpression':
                visitPlace(node);
                break;
            case 'TableCallExpression':
                visit(node.base);
                visit(node.arguments);
                break;
            case 'UnaryExpression':
                visit(node.argument);
                break;
            case 'BinaryExpression':
            case 'LogicalExpression':
                visit(node.left);
                visit(node.right);
                break;
            case 'TableConstructorExpression':
                visitAll(node.fields);
                break;
            case 'TableKey':
                visit(node.key);
                visit(node.value);
                break;
            case 'TableKeyString':
            case 'TableValue':
                visit(node.value);
                break;
            case 'FunctionDeclaration':
                visitFunction(node);
                break;
            case 'LocalStatement': {
                const declared = node.variables.map(() => createStart());
                if (node.init.length > 0) {
                    giveValues(declared, node.init);
                }

                node.variables.forEach((variable, index) => {
                    const value = index < node.init.length ? readValue(text, node.init[index]) : undefined;
                    const shownValue = value !== undefined && isShown(value) ? ` = ${value}` : '';
                    declare(variable, 'local', `local ${variable.name}${shownValue}`, declared[index]);
                });
                break;
            }
            case 'AssignmentStatement':
                giveValues(node.variables.map(variable => visitPlace(variable, true)), node.init);
                break;
            case 'CallStatement':
                visit(node.expression);
                break;
            case 'ReturnStatement':
                visitAll(node.arguments);
                break;
            case 'IfStatement':
                visitAll(node.clauses);
                break;
            case 'IfClause':
            case 'ElseifClause':
            case 'WhileStatement':
                visit(node.condition);
                visitBlock(() => visitAll(node.body));
                break;
            case 'ElseClause':
            case 'DoStatement':
                visitBlock(() => visitAll(node.body));
                break;
            case 'RepeatStatement':
                // visits the condition inside the block because Lua ends the locals of the body after the condition
                visitBlock(() => {
                    visitAll(node.body);
                    visit(node.condition);
                });
                break;
            case 'ForNumericStatement':
                visitLoop(node.range[0], [node.variable], node.step ? [node.start, node.end, node.step] : [node.start, node.end], node.body);
                break;
            case 'ForGenericStatement':
                visitLoop(node.range[0], node.variables, node.iterators, node.body);
        }
    }

    const last = chunk.body.at(-1);
    if (last?.type === 'ReturnStatement') {
        visitAll(chunk.body.slice(0, -1));
        giveValues([result], last.arguments);
    } else {
        visitAll(chunk.body);
    }

    // starts over without a function that the script replaces because a call before the new value counts too
    const kept = followed.filter(name => !globals.fields.get(name)?.values.length);

    return kept.length < followed.length ? findNames(text, chunk, functionRows, kept) : { locals, paths, requires, result };
}

/**
 * Lists the locals and parameters of a script, each with the places that Lua's scope rules link to the declaration, the
 * paths from a global or a local with their values, and the scripts that the script requires. A method's hidden
 * parameter `self` isn't a local and stands for the path of the method's table. `functionRows` has the row of each
 * function by the end of its parameters. Returns empty lists for a script that `readSyntax` can't read.
 */
export function readNames(text: string, functionRows: Map<number, number>): Names {
    return readSyntax(text, parseText => findNames(text, parseText(), functionRows, ['require', 'setmetatable']))
        ?? { locals: [], paths: new Map(), requires: [], result: createStart() };
}
