/// <reference types="vite/client" />
import cGrammarUrl from '@codingame/monaco-vscode-cpp-default-extension/resources/c.tmLanguage.json?url';
import cConfigurationUrl from '@codingame/monaco-vscode-cpp-default-extension/resources/language-configuration.json?url';
import csharpGrammarUrl from '@codingame/monaco-vscode-csharp-default-extension/resources/csharp.tmLanguage.json?url';
import csharpConfigurationUrl from '@codingame/monaco-vscode-csharp-default-extension/resources/language-configuration.json?url';
import csharpManifest from '@codingame/monaco-vscode-csharp-default-extension/resources/package.json';
import javaGrammarUrl from '@codingame/monaco-vscode-java-default-extension/resources/java.tmLanguage.json?url';
import javaConfigurationUrl from '@codingame/monaco-vscode-java-default-extension/resources/language-configuration.json?url';
import luaConfigurationUrl from '@codingame/monaco-vscode-lua-default-extension/resources/language-configuration.json?url';
import luaGrammarUrl from '@codingame/monaco-vscode-lua-default-extension/resources/lua.tmLanguage.json?url';
import assemblyConfigurationUrl from './grammars/assembly.language-configuration.json?url';
import assemblyGrammarUrl from './grammars/assembly.tmLanguage.json?url';
import bytecodeConfigurationUrl from './grammars/bytecode.language-configuration.json?url';
import bytecodeGrammarUrl from './grammars/bytecode.tmLanguage.json?url';
import gmlConfigurationUrl from './grammars/gml.language-configuration.json?url';
import gmlGrammarUrl from './grammars/gml.tmLanguage.json?url';
import ilConfigurationUrl from './grammars/il.language-configuration.json?url';
import ilGrammarUrl from './grammars/il.tmLanguage.json?url';
import listingConfigurationUrl from './grammars/listing.language-configuration.json?url';
import listingGrammarUrl from './grammars/listing.tmLanguage.json?url';
import watConfigurationUrl from './grammars/wat.language-configuration.json?url';
import watGrammarUrl from './grammars/wat.tmLanguage.json?url';

/**
 * A language's TextMate grammar and language configuration, which the workbench fetches for the language's first
 * document. The scopes in `unbalancedBracketScopes` mark characters like the `<` of an operator, which the bracket pair
 * colorization doesn't take as brackets.
 */
export interface Grammar {
    scopeName: string;
    grammarUrl: string;
    configurationUrl: string;
    unbalancedBracketScopes?: string[];
}

const [{ unbalancedBracketScopes }] = csharpManifest.contributes.grammars;

/**
 * Maps a view's language to its grammar, from a default extension or from the site's own files. Takes only the files'
 * URLs and the grammar's bracket scopes from a default extension because its module would add snippets and texts to the
 * start.
 */
export const grammars: Record<string, Grammar> = {
    assembly: { scopeName: 'source.assembly', grammarUrl: assemblyGrammarUrl, configurationUrl: assemblyConfigurationUrl },
    bytecode: { scopeName: 'source.bytecode', grammarUrl: bytecodeGrammarUrl, configurationUrl: bytecodeConfigurationUrl },
    c: { scopeName: 'source.c', grammarUrl: cGrammarUrl, configurationUrl: cConfigurationUrl },
    csharp: { scopeName: 'source.cs', grammarUrl: csharpGrammarUrl, configurationUrl: csharpConfigurationUrl, unbalancedBracketScopes },
    gml: { scopeName: 'source.gml', grammarUrl: gmlGrammarUrl, configurationUrl: gmlConfigurationUrl },
    il: { scopeName: 'source.il', grammarUrl: ilGrammarUrl, configurationUrl: ilConfigurationUrl },
    java: { scopeName: 'source.java', grammarUrl: javaGrammarUrl, configurationUrl: javaConfigurationUrl },
    listing: { scopeName: 'source.listing', grammarUrl: listingGrammarUrl, configurationUrl: listingConfigurationUrl },
    lua: { scopeName: 'source.lua', grammarUrl: luaGrammarUrl, configurationUrl: luaConfigurationUrl },
    wat: { scopeName: 'source.wat', grammarUrl: watGrammarUrl, configurationUrl: watConfigurationUrl },
};
