import type { Chunk, Expression, FunctionDeclaration, Identifier, Node, Statement } from 'luaparse';
import { findKeyword, findParametersEnd, readSyntax } from './syntax';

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

function findLocals(text: string, { body }: Chunk): Local[] {
    const locals: Local[] = [];
    // name -> the local that the name stands for at the visited place, or `undefined` for a method's own `self`
    const visible = new Map<string, Local | undefined>();
    // the locals that the declarations of the open blocks hid, with the last one at the end
    const hidden: [name: string, local: Local | undefined][] = [];

    function show(name: string, local: Local | undefined) {
        hidden.push([name, visible.get(name)]);
        visible.set(name, local);
    }

    function declare({ name, range }: Identifier, kind: Local['kind'], declaration: string, hasValue: boolean) {
        const local = { name, kind, declaration, hasValue, start: range[0], uses: [] };
        locals.push(local);
        show(name, local);
    }

    // visits the parts of a block and then ends the locals that the block declares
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
        if (isLocal) {
            const declared = identifier as Identifier;
            declare(declared, 'local', isShown(head) ? head : `local ${declared.name}`, true);
        } else if (identifier) {
            visit(identifier);
        }

        visitBlock(() => {
            if (identifier?.type === 'MemberExpression' && identifier.indexer === ':') {
                show('self', undefined);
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

    function visit(node: Node) {
        switch (node.type) {
            case 'Identifier':
                visible.get(node.name)?.uses.push(node.range[0]);
                break;
            case 'MemberExpression':
            case 'StringCallExpression':
                visit(node.base);
                break;
            case 'IndexExpression':
                visit(node.base);
                visit(node.index);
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
                    declare(variable, 'local', `local ${variable.name}${shownValue}`, node.init.length > 0);
                });
                break;
            case 'AssignmentStatement':
                visitAll(node.variables);
                visitAll(node.init);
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

    visitAll(body);

    return locals;
}

/**
 * Lists the locals and parameters of a script, each with the places that Lua's scope rules link to the declaration.
 * Leaves out a method's hidden parameter `self`. Returns an empty list for a script that `readSyntax` can't read.
 */
export function listLocals(text: string): Local[] {
    return readSyntax(text, parseText => findLocals(text, parseText())) ?? [];
}
