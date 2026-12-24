import type { Chunk, Expression, FunctionDeclaration, Identifier, Node, Statement } from 'luaparse';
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

/** A global or a field of a global or a local, like `Timer.after`, with the places of the last name in the path. */
export interface NamePath {
    /**
     * The quoted names from the global on, like `"Timer""after"`, or `null` for a path that starts at a local or that
     * has a name with a replacement character.
     */
    globalKey: string | null;
    /** The places that don't give the path a value. */
    uses: { start: number; length: number }[];
    /** The starts of places that give the path a value, like `function Timer.after()` or `Timer = { after = 1 }`. */
    values: number[];
    /** The name of a field -> the path of the field. */
    fields: Map<string, NamePath>;
}

/** The names in a script's text. */
export interface Names {
    locals: Local[];
    paths: NamePath[];
}

/** The path that a name stands for at a place, without a local for a method's hidden parameter `self`. */
interface VisibleName {
    path: NamePath;
    local?: Local;
}

// the most UTF-16 units of a value or of a function's or loop's head in a declaration
const maxShownLength = 100;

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

function createPath(globalKey: string | null): NamePath {
    return { globalKey, uses: [], values: [], fields: new Map() };
}

function findNames(text: string, { body }: Chunk): Names {
    const locals: Local[] = [];
    const paths: NamePath[] = [];
    // the path that each global is a field of
    const globals = createPath('');
    // name -> the local or the method's `self` that the name stands for at the visited place, or `undefined` for a
    // global
    const visible = new Map<string, VisibleName | undefined>();
    // the names that the declarations of the open blocks hid, with the last one at the end
    const hidden: [name: string, shown: VisibleName | undefined][] = [];

    function show(name: string, shown: VisibleName) {
        hidden.push([name, visible.get(name)]);
        visible.set(name, shown);
    }

    // adds a place to the path of a field and returns the path
    function addPlace(base: NamePath, name: string, start: number, length: number, getsValue: boolean): NamePath {
        // adds a new path for each name with a replacement character because different bytes decode to the character
        const isAmbiguous = name.includes('\ufffd');
        let path = isAmbiguous ? undefined : base.fields.get(name);
        if (!path) {
            path = createPath(base.globalKey === null || isAmbiguous ? null : base.globalKey + JSON.stringify(name));
            base.fields.set(name, path);
            paths.push(path);
        }

        if (getsValue) {
            path.values.push(start);
        } else if (length > 0) {
            path.uses.push({ start, length });
        }

        return path;
    }

    // adds the places where a table constructor sets the fields of a path, also in the tables inside the table
    function addFields(path: NamePath, value: Expression | undefined) {
        if (value?.type !== 'TableConstructorExpression') {
            return;
        }

        for (const field of value.fields) {
            if (field.type === 'TableKeyString') {
                addFields(addPlace(path, field.key.name, field.key.range[0], field.key.name.length, true), field.value);
            } else if (field.type === 'TableKey' && field.key.type === 'StringLiteral') {
                const { name, nameStart, nameLength } = readString(field.key);
                addFields(addPlace(path, name, nameStart, nameLength, true), field.value);
            }
        }
    }

    function declare({ name, range }: Identifier, kind: Local['kind'], declaration: string, hasValue: boolean): NamePath {
        const path = createPath(null);
        const local = { name, kind, declaration, hasValue, start: range[0], uses: [] };
        locals.push(local);
        show(name, { path, local });

        return path;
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

    function visitFunction(node: FunctionDeclaration) {
        const { identifier, isLocal, parameters, body } = node;
        const head = text.slice(node.range[0], findParametersEnd(text, node));
        let methodTable: NamePath | undefined;
        if (isLocal) {
            const declared = identifier as Identifier;
            declare(declared, 'local', isShown(head) ? head : `local ${declared.name}`, true);
        } else if (identifier?.type === 'MemberExpression') {
            const { name, range } = identifier.identifier;
            // always finds a path because a `function` statement only has names and no calls or indexes
            const table = visitPlace(identifier.base)!;
            addPlace(table, name, range[0], name.length, true);
            methodTable = identifier.indexer === ':' ? table : undefined;
        } else if (identifier) {
            visitPlace(identifier, true);
        }

        visitBlock(() => {
            if (methodTable) {
                show('self', { path: methodTable });
            }
            for (const parameter of parameters) {
                if (parameter.type === 'Identifier') {
                    declare(parameter, 'parameter', isShown(head) ? head : parameter.name, true);
                }
            }

            visitAll(body);
        });
    }

    function visitLoop(start: number, variables: Identifier[], expressions: Expression[], body: Statement[]) {
        visitAll(expressions);
        const head = text.slice(start, findKeyword(text, 'do', expressions.at(-1)!.range[1])).trimEnd();

        visitBlock(() => {
            for (const variable of variables) {
                declare(variable, 'local', isShown(head) ? head : variable.name, true);
            }

            visitAll(body);
        });
    }

    // visits an expression and adds its place to its path. Returns `undefined` for an expression with another part,
    // like `list[1].x`
    function visitPlace(node: Expression, getsValue = false): NamePath | undefined {
        switch (node.type) {
            case 'Identifier': {
                const { name, range: [start] } = node;
                const shown = visible.get(name);
                if (!shown) {
                    return addPlace(globals, name, start, name.length, getsValue);
                }

                shown.local?.uses.push(start);

                // ignores a value for a method's hidden `self` because the method's table doesn't get the value
                return getsValue && !shown.local ? undefined : shown.path;
            }
            case 'MemberExpression': {
                const { name, range: [start] } = node.identifier;
                const base = visitPlace(node.base);

                return base && addPlace(base, name, start, name.length, getsValue);
            }
            case 'IndexExpression': {
                const base = visitPlace(node.base);
                if (node.index.type !== 'StringLiteral') {
                    visit(node.index);

                    return undefined;
                }

                const { name, nameStart, nameLength } = readString(node.index);

                return base && addPlace(base, name, nameStart, nameLength, getsValue);
            }
            default:
                visit(node);

                return undefined;
        }
    }

    function visit(node: Node) {
        switch (node.type) {
            case 'Identifier':
            case 'MemberExpression':
            case 'IndexExpression':
                visitPlace(node);
                break;
            case 'StringCallExpression':
                visit(node.base);
                break;
            case 'CallExpression':
                visit(node.base);
                visitAll(node.arguments);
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
            case 'LocalStatement':
                visitAll(node.init);
                node.variables.forEach((variable, index) => {
                    const value = index < node.init.length ? readValue(text, node.init[index]) : undefined;
                    const shownValue = value !== undefined && isShown(value) ? ` = ${value}` : '';
                    addFields(declare(variable, 'local', `local ${variable.name}${shownValue}`, node.init.length > 0), node.init[index]);
                });
                break;
            case 'AssignmentStatement': {
                const assigned = node.variables.map(variable => visitPlace(variable, true));
                visitAll(node.init);
                for (const [index, path] of assigned.entries()) {
                    if (path) {
                        addFields(path, node.init[index]);
                    }
                }
                break;
            }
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

    visitAll(body);

    return { locals, paths };
}

/**
 * Lists the locals and parameters of a script, each with the places that Lua's scope rules link to the declaration, and
 * the paths from a global or a local. A method's hidden parameter `self` isn't a local and stands for the path of the
 * method's table. Returns empty lists for a script that `readSyntax` can't read.
 */
export function readNames(text: string): Names {
    return readSyntax(text, parseText => findNames(text, parseText())) ?? { locals: [], paths: [] };
}
