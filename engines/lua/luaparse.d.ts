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
        /** The character between the base and the name, which is a colon in a method's name or call. */
        indexer: '.' | ':';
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

    export interface OtherLiteral extends Places {
        type: 'NumericLiteral' | 'BooleanLiteral' | 'NilLiteral';
    }

    export interface CallExpression extends Places {
        type: 'CallExpression';
        base: Expression;
        arguments: Expression[];
    }

    /** A call with a table and without parentheses, like `f { 1 }`. */
    export interface TableCallExpression extends Places {
        type: 'TableCallExpression';
        base: Expression;
        arguments: TableConstructorExpression;
    }

    /** A call with a string and without parentheses, like `f "x"`. */
    export interface StringCallExpression extends Places {
        type: 'StringCallExpression';
        base: Expression;
        argument: StringLiteral;
    }

    export interface UnaryExpression extends Places {
        type: 'UnaryExpression';
        argument: Expression;
    }

    export interface BinaryExpression extends Places {
        type: 'BinaryExpression' | 'LogicalExpression';
        left: Expression;
        right: Expression;
    }

    export interface TableConstructorExpression extends Places {
        type: 'TableConstructorExpression';
        fields: (TableKey | TableKeyString | TableValue)[];
    }

    /** A function with a name, or a function in an expression, which has `null` as its identifier. */
    export interface FunctionDeclaration extends Places {
        type: 'FunctionDeclaration';
        identifier: Identifier | MemberExpression | null;
        /** Whether the function starts with `local function`. */
        isLocal: boolean;
        parameters: (Identifier | VarargLiteral)[];
        body: Statement[];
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

    export interface CallStatement extends Places {
        type: 'CallStatement';
        expression: Expression;
    }

    export interface ReturnStatement extends Places {
        type: 'ReturnStatement';
        arguments: Expression[];
    }

    export interface DoStatement extends Places {
        type: 'DoStatement';
        body: Statement[];
    }

    export interface WhileStatement extends Places {
        type: 'WhileStatement';
        condition: Expression;
        body: Statement[];
    }

    export interface RepeatStatement extends Places {
        type: 'RepeatStatement';
        condition: Expression;
        body: Statement[];
    }

    export interface IfStatement extends Places {
        type: 'IfStatement';
        clauses: (ConditionClause | ElseClause)[];
    }

    export interface ConditionClause extends Places {
        type: 'IfClause' | 'ElseifClause';
        condition: Expression;
        body: Statement[];
    }

    export interface ElseClause extends Places {
        type: 'ElseClause';
        body: Statement[];
    }

    export interface ForNumericStatement extends Places {
        type: 'ForNumericStatement';
        variable: Identifier;
        start: Expression;
        end: Expression;
        step: Expression | null;
        body: Statement[];
    }

    export interface ForGenericStatement extends Places {
        type: 'ForGenericStatement';
        variables: Identifier[];
        iterators: Expression[];
        body: Statement[];
    }

    export interface JumpStatement extends Places {
        type: 'BreakStatement' | 'GotoStatement' | 'LabelStatement';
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

    /** A field of a table without a key. */
    export interface TableValue extends Places {
        type: 'TableValue';
        value: Expression;
    }

    /** A whole script. */
    export interface Chunk extends Places {
        type: 'Chunk';
        body: Statement[];
    }

    export type Expression =
        | Identifier
        | MemberExpression
        | IndexExpression
        | StringLiteral
        | VarargLiteral
        | OtherLiteral
        | CallExpression
        | TableCallExpression
        | StringCallExpression
        | UnaryExpression
        | BinaryExpression
        | TableConstructorExpression
        | FunctionDeclaration;
    export type Statement =
        | FunctionDeclaration
        | LocalStatement
        | AssignmentStatement
        | CallStatement
        | ReturnStatement
        | DoStatement
        | WhileStatement
        | RepeatStatement
        | IfStatement
        | ForNumericStatement
        | ForGenericStatement
        | JumpStatement;
    export type Node = Expression | Statement | ConditionClause | ElseClause | TableKey | TableKeyString | TableValue | Chunk;

    export interface Options {
        luaVersion: 'LuaJIT' | '5.3';
        /** Whether a name can have letters outside ASCII. */
        extendedIdentifiers: boolean;
        comments: boolean;
        ranges: boolean;
        /** Runs for each whole node, after it ran for the nodes inside the node. */
        onCreateNode?(node: Node): void;
    }

    /** Parses a script. Throws a `SyntaxError` for a text that isn't Lua. */
    export function parse(text: string, options: Options): Chunk;
}
