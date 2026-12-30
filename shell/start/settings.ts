import type { Manifest, SettingsSection } from '#contract/manifest';
import type { workspace } from 'vscode';
import type { OpenFiles } from '../files/files';
import type { SiteEngine } from './engines';

/** The part of `vscode.workspace` that reads the user's settings. */
type Configuration = Pick<typeof workspace, 'getConfiguration' | 'onDidChangeConfiguration'>;

// writes the part of a setting's key before the setting's name, like `decompiler.c#`
function formatSectionKey({ id }: SettingsSection): string {
    return `decompiler.${id}`;
}

/** Writes a section of the Settings editor for each engine with settings, in the order of the engines. */
export function writeSettingsSections(manifests: Manifest[]) {
    return manifests.flatMap(({ settings }) => settings ?? []).map((section, sectionIndex) => {
        const sectionKey = formatSectionKey(section);
        // keeps the manifest's order through `order` because the Settings editor sorts settings without it by key
        const properties = Object.entries(section.properties).map(([name, setting], index) => {
            return [`${sectionKey}.${name}`, { ...setting, order: index }];
        });

        return { id: sectionKey, title: section.title, order: sectionIndex, properties: Object.fromEntries(properties) };
    });
}

function readValues(section: SettingsSection, configuration: Configuration): Record<string, unknown> {
    const stored = configuration.getConfiguration(formatSectionKey(section));

    return Object.fromEntries(Object.entries(section.properties).map(([name, setting]) => {
        const value = stored.get(name);

        // takes the default from the manifest because a value in `settings.json` can be of another type and because the
        // workbench doesn't have the defaults yet when the page starts
        return [name, typeof value === setting.type ? value : setting.default];
    }));
}

/**
 * Calls `configure` of each engine with settings at once and again after each change of the engine's values, and then
 * refreshes the engine's open files. A setting whose value isn't of the setting's type gets its default.
 */
export function configureEngines(engines: SiteEngine[], configuration: Configuration, openFiles: Pick<OpenFiles, 'refreshFiles'>) {
    for (const siteEngine of engines) {
        const { settings } = siteEngine.manifest;
        if (!settings) {
            continue;
        }

        let lastValues: string | undefined;
        const configure = () => {
            const values = readValues(settings, configuration);
            const text = JSON.stringify(values);
            // compares the values because the event also fires for the settings of the workbench and of other engines
            if (text !== lastValues) {
                lastValues = text;
                siteEngine.engine.configure(values).catch((error: unknown) => console.error(error));
                // refreshes right after the call because the engine runs `configure` before the reads that follow
                openFiles.refreshFiles(siteEngine);
            }
        };

        configure();
        configuration.onDidChangeConfiguration(configure);
    }
}
