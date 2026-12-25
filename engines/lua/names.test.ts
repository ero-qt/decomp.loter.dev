import { expect, mock, spyOn, test } from 'bun:test';
import * as luaparse from 'luaparse';
import { fileURLToPath } from 'node:url';
import { type Local, readNames } from './names';
import { compileSource } from './testing';

function readLocals(text: string): Local[] {
    return readNames(text, new Map()).locals;
}

// writes the number of each local after its names, like `local x1 = 1 print(x1)`, counted in the order of the
// declarations
function numberLocals(text: string): string {
    const locals = readLocals(text).sort((first, second) => first.start - second.start);
    const ends = locals.flatMap(({ name, start, uses }, index) => [start, ...uses].map(place => ({ end: place + name.length, number: index + 1 })));

    return ends
        .sort((first, second) => second.end - first.end)
        .reduce((numbered, { end, number }) => `${numbered.slice(0, end)}${number}${numbered.slice(end)}`, text);
}

function findLocals(text: string, name: string): Local[] {
    return readLocals(text).filter(local => local.name === name);
}

for (const { rule, source, expected } of [
    {
        rule: 'a local from the statement after its declaration on',
        source: 'print(x) local x = 1 print(x) x = x + 1',
        expected: 'print(x) local x1 = 1 print(x1) x1 = x1 + 1',
    },
    {
        rule: 'the name in the value of a local with the same name to the outer local',
        source: 'local x = 1 local x, y = x, x print(x, y)',
        expected: 'local x1 = 1 local x2, y3 = x1, x1 print(x2, y3)',
    },
    {
        rule: 'a local function in its own body',
        source: 'local function f() return f() end f()',
        expected: 'local function f1() return f1() end f1()',
    },
    {
        rule: 'a function in the value of a local to the outer local',
        source: 'local f local f = function() return f() end f()',
        expected: 'local f1 local f2 = function() return f1() end f2()',
    },
    {
        rule: "a numeric loop's variable only in the loop's body",
        source: 'local i = 1 for i = i, i + 9, i do print(i) end print(i)',
        expected: 'local i1 = 1 for i2 = i1, i1 + 9, i1 do print(i2) end print(i1)',
    },
    {
        rule: "a generic loop's variables only in the loop's body",
        source: 'local k, v = {} for k, v in pairs(k), v do print(k, v) end print(k, v)',
        expected: 'local k1, v2 = {} for k3, v4 in pairs(k1), v2 do print(k3, v4) end print(k1, v2)',
    },
    {
        rule: "a local of a loop's body in the condition after `until`",
        source: 'local done repeat local done = step() until done print(done)',
        expected: 'local done1 repeat local done2 = step() until done2 print(done1)',
    },
    {
        rule: 'a local of a `while` loop only in its body',
        source: 'local x while x do local x = 1 print(x) end print(x)',
        expected: 'local x1 while x1 do local x2 = 1 print(x2) end print(x1)',
    },
    {
        rule: 'a local of an `if` clause only in the clause',
        source: 'local x if x then local x print(x) elseif x then local x print(x) else print(x) local x print(x) end print(x)',
        expected: 'local x1 if x1 then local x2 print(x2) elseif x1 then local x3 print(x3) else print(x1) local x4 print(x4) end print(x1)',
    },
    {
        rule: 'a local of a `do` block only in the block',
        source: 'do local x = 1 print(x) end print(x)',
        expected: 'do local x1 = 1 print(x1) end print(x)',
    },
    {
        rule: 'the later of 2 locals with the same name in 1 block',
        source: 'local x = 1 print(x) local x = 2 print(x)',
        expected: 'local x1 = 1 print(x1) local x2 = 2 print(x2)',
    },
    {
        rule: 'the last of 2 parameters or variables with the same name',
        source: 'local a, a = 1, 2 print(a) function f(b, b) return b end for c, c in d do print(c) end',
        expected: 'local a1, a2 = 1, 2 print(a2) function f(b3, b4) return b4 end for c5, c6 in d do print(c6) end',
    },
    {
        rule: 'parameters and locals of the functions around a function',
        source: 'local a = 1 function f(b) return function(c, ...) local a = a + b return a, b, c, ... end end print(a, b, c)',
        expected: 'local a1 = 1 function f(b2) return function(c3, ...) local a4 = a1 + b2 return a4, b2, c3, ... end end print(a1, b, c)',
    },
    {
        rule: "the outer `self` outside a method and not the method's own",
        source: 'local self = {} function self:f() self.x = function() return self end end function self.g() return self end',
        expected: 'local self1 = {} function self1:f() self.x = function() return self end end function self1.g() return self1 end',
    },
    {
        rule: 'a parameter `self` of a function or a method',
        source: 'function T.f(self) return self end function T:g(self) return self end',
        expected: 'function T.f(self1) return self1 end function T:g(self2) return self2 end',
    },
    {
        rule: 'a table and not its fields, methods and keys',
        source: 'local x, t = 1, {} t.x = { x = x, [x] = t.x, x } t:x(x) t[x].x()',
        expected: 'local x1, t2 = 1, {} t2.x = { x = x1, [x1] = t2.x, x1 } t2:x(x1) t2[x1].x()',
    },
    {
        rule: 'a local and not a label with the same name',
        source: 'local x = 1 goto x ::x:: print(x)',
        expected: 'local x1 = 1 goto x ::x:: print(x1)',
    },
    {
        rule: 'a local in every kind of expression and call',
        source: 'local x = 1 x "a" x { x } x[[b]].y = not x and -x .. (x) x(x)(x) return x, function() x() end',
        expected: 'local x1 = 1 x1 "a" x1 { x1 } x1[[b]].y = not x1 and -x1 .. (x1) x1(x1)(x1) return x1, function() x1() end',
    },
    {
        rule: 'a function that a script assigns to a local or to a field of a local',
        source: 'local f, t function f() end function t.f() end function g() end',
        expected: 'local f1, t2 function f1() end function t2.f() end function g() end',
    },
    {
        rule: 'names after a `#` line and letters outside ASCII',
        source: '#!/usr/bin/lua "x"\nlocal größe = "😀" print("✓", größe)',
        expected: '#!/usr/bin/lua "x"\nlocal größe1 = "😀" print("✓", größe1)',
    },
    {
        rule: 'names that a JavaScript object has as properties',
        source: 'print(constructor) local __proto__, toString = {} print(__proto__, toString, constructor)',
        expected: 'print(constructor) local __proto__1, toString2 = {} print(__proto__1, toString2, constructor)',
    },
    {
        rule: 'names in a script that only parses as Lua 5.3',
        source: 'local x = 7 // 2 print(x & 1)',
        expected: 'local x1 = 7 // 2 print(x1 & 1)',
    },
    {
        rule: 'locals with the attributes of Lua 5.4',
        source: 'local x <const>, y, größe<close> = 7 // 2, x local const, close < const > = x < const, y > x print(größe, close)',
        expected: 'local x1 <const>, y2, größe3<close> = 7 // 2, x local const4, close5 < const > = x1 < const, y2 > x1 print(größe3, close5)',
    },
]) {
    test(`lua engine links ${rule}`, () => {
        expect(numberLocals(source)).toBe(expected);
    });
}

for (const { title, source } of [
    { title: "the fixture's script", source: await Bun.file(fileURLToPath(new URL('fixture/src/shapes.lua', import.meta.url))).text() },
    {
        title: 'a script that uses 3 names for all its locals',
        source: `
local a, b = b, a
local function self(a, b) return self(b, function(b) a, b = b, self end) end
function a:b(a) local b = self repeat local self = a(b) until self or b end
function b.a(self, b) for a = a, b, self do local b = a; self[b] = { a = a, [b] = self.b } end return a end
for a, b in a, b, self do local a = b if a then local b = a elseif b then b = a else self = b end end
while a do local a; function a() return a end; do local a = a b = a end a = b end
return function(...) local b, a = ..., b return a, b, self end
`,
    },
]) {
    test(`lua engine finds the same locals as the compiler in ${title}`, async () => {
        const renamed = numberLocals(source);
        const [bytes, renamedBytes] = await Promise.all([source, renamed].map(text => compileSource('shapes-stripped.luac', text).bytes()));

        expect(bytes).not.toBeEmpty();
        expect(renamedBytes).toEqual(bytes);
    });
}

test('lua engine lists the kind of each local and whether the local gets a value', () => {
    const source = `
local a, b
local c, d = 1
local function e(f, ...) end
for g = 1, 2 do end
for h, i in pairs(a) do end
`;

    expect(readLocals(source).map(({ name, kind, hasValue }) => `${name} ${kind} ${hasValue}`).sort()).toEqual([
        'a local false',
        'b local false',
        'c local true',
        'd local true',
        'e local true',
        'f parameter true',
        'g local true',
        'h local true',
        'i local true',
    ]);
});

for (const { source, declarations } of [
    { source: 'local x, width', declarations: ['local width'] },
    { source: 'local width --[[ wide ]] = 5 -- units', declarations: ['local width = 5'] },
    {
        source: 'local width, height, depth, width = 5, f(), 7',
        declarations: ['local width = 5', 'local width'],
    },
    { source: 'local x, width = 1, ( (f()) ) print((width))', declarations: ['local width = ( (f()) )'] },
    { source: 'local width = (a or b) * (c + d)', declarations: ['local width = (a or b) * (c + d)'] },
    { source: 'local width = {\n    5,\n}', declarations: ['local width'] },
    { source: 'local width = (\n5\n)', declarations: ['local width'] },
    { source: 'local function width(a, --[[ (b) ]] b) end', declarations: ['local function width(a, --[[ (b) ]] b)'] },
    { source: 'local function width(\na) end', declarations: ['local width'] },
    { source: 'function Shape:scale(width, ...) end', declarations: ['function Shape:scale(width, ...)'] },
    { source: 'scale = function(width) end', declarations: ['function(width)'] },
    { source: 'function scale(a,\nwidth) end', declarations: ['width'] },
    { source: 'for width = 1, (#list) do end', declarations: ['for width = 1, (#list)'] },
    { source: 'for width = 9, 1, -2 --[[ do ]] do end', declarations: ['for width = 9, 1, -2 --[[ do ]]'] },
    { source: 'for width = 1, (#list)\n-- each\ndo end', declarations: ['width'] },
    { source: 'for width = 1, (#list)\ndo end', declarations: ['for width = 1, (#list)'] },
    { source: 'for _, width in ipairs(list) do end', declarations: ['for _, width in ipairs(list)'] },
    { source: 'for _, width in ipairs({\n1 }) do end', declarations: ['width'] },
]) {
    test(`lua engine declares \`width\` as ${declarations.join(' and ')} in ${JSON.stringify(source)}`, () => {
        expect(findLocals(source, 'width').map(local => local.declaration)).toEqual(declarations);
    });
}

test('lua engine leaves a value or a head over 100 UTF-16 units out of a declaration', () => {
    const value = `"${'😀'.repeat(49)}"`;
    const name = 'n'.repeat(100 - 'function (a)'.length);
    const list = 'l'.repeat(100 - 'for a in '.length);

    expect(findLocals(`local a = ${value}`, 'a')[0].declaration).toBe(`local a = ${value}`);
    expect(findLocals(`local a = ${value}x`.replace('"x', 'x"'), 'a')[0].declaration).toBe('local a');
    expect(findLocals(`function ${name}(a) end`, 'a')[0].declaration).toBe(`function ${name}(a)`);
    expect(findLocals(`function ${name}n(a) end`, 'a')[0].declaration).toBe('a');
    expect(findLocals(`for a in ${list} do end`, 'a')[0].declaration).toBe(`for a in ${list}`);
    expect(findLocals(`for a in ${list}l do end`, 'a')[0].declaration).toBe('a');
});

test("lua engine doesn't link the names in a script that doesn't parse or is longer than 2 MB", () => {
    const limit = 2 * 1024 * 1024;

    expect(readLocals('local x = 1 print(x')).toEqual([]);
    expect(readLocals('local x = 1 --'.padEnd(limit, ' '))).toHaveLength(1);
    expect(readLocals('local x = 1 --'.padEnd(limit + 1, ' '))).toEqual([]);
});

test("lua engine doesn't link the names in a script whose syntax tree is too deep for the stack", () => {
    expect(readLocals(`local x = 1 x = ${'x + '.repeat(100)}x`)).toHaveLength(1);
    expect(readLocals(`local x = 1 x = ${'x + '.repeat(200000)}x`)).toEqual([]);
    expect(readLocals(`local x = 1 x = ${'{'.repeat(200000)}`)).toEqual([]);
});

test("lua engine doesn't hide an error that isn't about the script", () => {
    spyOn(luaparse, 'parse').mockImplementation(() => {
        throw new TypeError('The parser is broken.');
    });

    try {
        expect(() => readLocals('local x = 1')).toThrow('The parser is broken.');
    } finally {
        mock.restore();
    }
});
