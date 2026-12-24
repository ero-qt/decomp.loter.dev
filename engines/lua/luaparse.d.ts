// types the parts of the package that the engine reads because the package doesn't have types
declare module 'luaparse' {
    interface Places {
        /** The start and the end in the text. */
        range: [start: number, end: number];
    }

    export interface Identifier extends Places {
        type: 'Identifier';
        name: string;
    }

    export interface MemberExpression extends Places {
        type: 'MemberExpression';
        base: Expression;
        identifier: Identifier;
    }

    export interface IndexExpression extends Places {
        type: 'IndexExpression';
        base: Expression;
        index: Expression;
    }

    export interface StringLiteral extends Places {
        type: 'StringLiteral';
        /** The literal as the text writes it, with its quotes or brackets. */
        raw: string;
    }

    export interface VarargLiteral extends Places {
        type: 'VarargLiteral';
    }

    /** A function with a name, or a function in an expression, which has `null` as its identifier. */
    export interface FunctionDeclaration extends Places {
        type: 'FunctionDeclaration';
        identifier: Identifier | MemberExpression | null;
        parameters: (Identifier | VarargLiteral)[];
    }

    export interface LocalStatement extends Places {
        type: 'LocalStatement';
        variables: Identifier[];
        init: Expression[];
    }

    export interface AssignmentStatement extends Places {
        type: 'AssignmentStatement';
        variables: Expression[];
        init: Expression[];
    }

    /** A field of a table with its key in brackets. */
    export interface TableKey extends Places {
        type: 'TableKey';
        key: Expression;
        value: Expression;
    }

    /** A field of a table with a name as its key. */
    export interface TableKeyString extends Places {
        type: 'TableKeyString';
        key: Identifier;
        value: Expression;
    }

    export type Expression = Identifier | MemberExpression | IndexExpression | StringLiteral | VarargLiteral | FunctionDeclaration;
    export type Node = Expression | LocalStatement | AssignmentStatement | TableKey | TableKeyString;

    export interface Options {
        luaVersion: 'LuaJIT' | '5.3';
        /** Whether a name can have letters outside ASCII. */
        extendedIdentifiers: boolean;
        comments: boolean;
        ranges: boolean;
        /** Runs for each whole node, after it ran for the nodes inside the node. */
        onCreateNode(node: Node): void;
    }

    /** Parses a script. Throws a `SyntaxError` for a text that isn't Lua. */
    export function parse(text: string, options: Options): void;
}
