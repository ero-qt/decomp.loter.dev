import { type GmlToken, tokenize } from './gml';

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
    /** The names of the parameters and of the `var`, `catch` and `static` variables, except a `static` function. */
    locals: Set<string>;
    /** Name -> the function in the function's code that the code can call by the name, or `null` for 2 functions. */
    functions: Map<string, GmlFunction | null>;
    /** Whether the function is inside a function without a name after `function`. */
    isInUnnamed: boolean;
    /** Whether the function runs for another instance or struct than the code around it, like a constructor. */
    hasOtherSelf: boolean;
}

/** A name in a GML text that can be the use of a function. */
export interface UsedName {
    token: GmlToken;
    /** The innermost function around the name, or the code outside the functions. */
    owner: GmlFunction;
    /** Whether the name is in a struct or a `with`, whose code runs for another struct or instance than the owner. */
    hasOtherSelf: boolean;
}

/** The functions of a GML text in the order of the text and the names that can be a use of a function. */
export interface GmlCode {
    functions: GmlFunction[];
    names: UsedName[];
}

/** The code between 2 brackets, or the whole text. */
interface Block {
    owner: GmlFunction;
    hasOtherSelf: boolean;
    /** The function whose parameters or code come next. */
    header?: GmlFunction;
    /** The keyword of the declaration that the block is in. */
    declaration?: 'parameters' | 'static' | 'var';
    /** Whether the next name is a name that the declaration adds. */
    isNameNext: boolean;
    /** Whether the code of a `with` comes next. */
    isWithNext: boolean;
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
        locals: new Set(),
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

// returns whether the name at the index isn't a declaration, a member of a struct or an instance, or a variable that
// gets a value
function canBeUse(tokens: GmlToken[], index: number): boolean {
    const before = tokens[index - 1]?.text;

    return before !== 'function' && before !== '.' && tokens[index + 1]?.text !== '=' && !isMemberSign(tokens, index + 1);
}

/** Reads the functions of a GML text and the names that can be a use of a function. */
export function readFunctions(text: string, hasEscapes: boolean): GmlCode {
    const tokens = tokenize(text, hasEscapes).filter(({ type }) => type !== 'comment');
    const functions: GmlFunction[] = [];
    const names: UsedName[] = [];
    const outside: GmlFunction = {
        outer: null,
        name: undefined,
        isDeclared: false,
        start: 0,
        end: 0,
        locals: new Set(),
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
            blocks.push(createBlock(header, false));
        } else if (header) {
            // leaves out the arguments for the constructor that the function inherits from, like `: Shape(arg0)`
            const isParameters = [tokens[index - 1], tokens[index - 2]].some(token => token?.text === 'function');
            blocks.push({ ...createBlock(header, false), ...(isParameters && { declaration: 'parameters', isNameNext: true }) });
        } else {
            const isStruct = isBrace && isMemberSign(tokens, index + 2);
            const isCatch = tokens[index - 1]?.text === 'catch';
            const hasOtherSelf = block.hasOtherSelf || isStruct || (isBrace && block.isWithNext);
            blocks.push({ ...createBlock(block.owner, hasOtherSelf), isNameNext: isCatch });
            block.isWithNext &&= !isBrace;
        }
    }

    function readSymbol(index: number, block: Block) {
        const [sign] = tokens[index].text;
        if ('([{'.includes(sign)) {
            openBlock(index, block);
        } else if (')]}'.includes(sign) && blocks.length > 1) {
            blocks.pop();
        } else if (sign === ',') {
            block.isNameNext = block.declaration !== undefined;
        } else if (sign === ';') {
            block.declaration = undefined;
            block.isNameNext = false;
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
            block.owner.locals.add(part);
            block.isNameNext = false;
        } else if (type === 'identifier' && canBeUse(tokens, index)) {
            names.push({ token, owner: block.owner, hasOtherSelf: block.hasOtherSelf });
        }
    }

    return { functions, names };
}
