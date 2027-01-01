import { readManifest } from '#contract/manifest';
import { expect, test } from 'bun:test';
import manifest from './manifest.json' with { type: 'json' };

test("dotnet engine's JSON manifest names the C# and IL views, PE files and limits that let a decompile finish", () => {
    expect(readManifest(manifest)).toEqual({
        id: 'dotnet',
        name: '.NET',
        extensions: ['.dll', '.exe', '.winmd'],
        magics: ['4d5a'],
        views: [
            { id: 'csharp', title: 'C#', extension: '.cs', language: 'csharp' },
            { id: 'il', title: 'IL', extension: '.il', language: 'il' },
        ],
        hasLinkedFiles: true,
        sortsMembers: true,
        memoryLimitBytes: 536870912,
        cancelLimitMs: 10000,
        priority: 10,
        formats: '.NET assemblies',
        fileNote: 'and .nupkg packages',
        settings: {
            id: 'c#',
            title: 'C#',
            properties: {
                languageVersion: {
                    type: 'string',
                    default: 'Latest',
                    enum: [
                        'Latest',
                        'C# 15',
                        'C# 14',
                        'C# 13',
                        'C# 12',
                        'C# 11',
                        'C# 10',
                        'C# 9',
                        'C# 8',
                        'C# 7.3',
                        'C# 7.2',
                        'C# 7.1',
                        'C# 7',
                        'C# 6',
                        'C# 5',
                        'C# 4',
                        'C# 3',
                        'C# 2',
                        'C# 1',
                    ],
                    description: 'Select version of language to output.',
                },
                asyncAwait: { type: 'boolean', default: true, description: 'Decompile async methods.' },
                yieldReturn: { type: 'boolean', default: true, description: 'Decompile enumerators (yield return).' },
                anonymousMethods: { type: 'boolean', default: true, description: 'Decompile anonymous methods and lambdas.' },
                queryExpressions: { type: 'boolean', default: true, description: 'Use LINQ expression syntax (from ... select).' },
                alwaysUseBraces: { type: 'boolean', default: true, description: 'Always use braces.' },
                alwaysQualifyMemberReferences: { type: 'boolean', default: false, description: 'Always write this. before members.' },
                alwaysShowEnumMemberValues: { type: 'boolean', default: false, description: 'Always show enum member values.' },
            },
        },
    });
});
