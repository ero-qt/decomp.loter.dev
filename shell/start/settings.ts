import type { SettingValues } from '#contract/engine';
import { isSettingValue, type Manifest, type SettingsSection } from '#contract/manifest';
import { defaultMemberOrder, memberGroups, type MemberOrder } from '#contract/rows';
import type { workspace } from 'vscode';
import type { RowDocuments } from '../documents/documents';
import type { OpenFiles } from '../files/files';
import type { SiteEngine } from './engines';

/** The part of `vscode.workspace` that reads the user's settings. */
type Configuration = Pick<typeof workspace, 'getConfiguration' | 'onDidChangeConfiguration'>;

/** The title of the Settings editor's entry with the member order and the engines' settings. */
export const settingsTitle = 'Decompiler';

/** The first part of each decompiler setting's key, like in `decompiler.memberOrder`. */
export const settingsKey = 'decompiler';

const memberOrderSection = {
    id: settingsKey,
    // uses the title of the entry because the Settings editor then shows the settings right in the entry
    title: settingsTitle,
    order: 0,
    properties: {
        [`${settingsKey}.memberOrder`]: {
            type: 'array',
            items: { type: 'string', enum: memberGroups },
            uniqueItems: true,
            default: defaultMemberOrder.groups,
            description: "The order of a type's members in the Symbols view and in C#.",
            order: 0,
        },
        [`${settingsKey}.sortMembers`]: {
            type: 'string',
            enum: ['name', 'file'] satisfies MemberOrder['sort'][],
            enumItemLabels: ['A to Z', 'As in the file'],
            default: defaultMemberOrder.sort,
            description: 'The order of the members in each group.',
            order: 1,
        },
    },
};

// writes the part of a setting's key before the setting's name, like `decompiler.c#`
function formatSectionKey({ id }: SettingsSection): string {
    return `${settingsKey}.${id}`;
}

/**
 * Writes the section of the Settings editor with the member order and a section for each engine with settings, in the
 * order of the engines.
 */
export function writeSettingsSections(manifests: Manifest[]) {
    const engineSections = manifests.flatMap(({ settings }) => settings ?? []).map((section, sectionIndex) => {
        const sectionKey = formatSectionKey(section);
        // keeps the manifest's order through `order` because the Settings editor sorts settings without it by key
        const properties = Object.entries(section.properties).map(([name, setting], index) => {
            return [`${sectionKey}.${name}`, { ...setting, order: index }];
        });

        return { id: sectionKey, title: section.title, order: sectionIndex + 1, properties: Object.fromEntries(properties) };
    });

    return [memberOrderSection, ...engineSections];
}

function readValues(section: SettingsSection, configuration: Configuration): Record<string, unknown> {
    const stored = configuration.getConfiguration(formatSectionKey(section));

    return Object.fromEntries(Object.entries(section.properties).map(([name, setting]) => {
        const value = stored.get(name);

        // takes the default from the manifest because a value in `settings.json` can be of another type and because the
        // workbench doesn't have the defaults yet when the page starts
        return [name, isSettingValue(setting.type, value) ? value : setting.default];
    }));
}

function readMemberOrder(configuration: Configuration): MemberOrder {
    const stored = configuration.getConfiguration(settingsKey);
    const value: unknown = stored.get('memberOrder');
    const groups: unknown[] = Array.isArray(value) ? value : [];
    // puts a group that isn't in the list after the others because the Settings editor can remove a group
    const findPlace = (group: string) => (groups.includes(group) ? groups.indexOf(group) : groups.length);

    return {
        groups: memberGroups.toSorted((first, second) => findPlace(first) - findPlace(second)),
        sort: stored.get('sortMembers') === 'file' ? 'file' : 'name',
    };
}

// calls `apply` with the values from `read` at once and again after each change of the values
function followValues<Values>(configuration: Configuration, read: () => Values, apply: (values: Values) => void) {
    let lastText: string | undefined;
    const follow = () => {
        const values = read();
        const text = JSON.stringify(values);
        // compares the values because the event also fires for every other setting
        if (text !== lastText) {
            lastText = text;
            apply(values);
        }
    };

    follow();
    configuration.onDidChangeConfiguration(follow);
}

/** Calls `sortMembers` with the user's member order at once and again after each change of the order. */
export function followMemberOrder(configuration: Configuration, sortMembers: (order: MemberOrder) => void) {
    followValues(configuration, () => readMemberOrder(configuration), sortMembers);
}

/**
 * Calls `configure` of each engine with settings or with documents that follow the member order at once and again after
 * each change of the engine's values. Then refreshes the engine's open files, or only reads their open documents again
 * when only the member order changed. A setting whose value isn't of the setting's type gets its default.
 */
export function configureEngines(
    engines: SiteEngine[],
    configuration: Configuration,
    openFiles: Pick<OpenFiles, 'files' | 'refreshFiles'>,
    documents: Pick<RowDocuments, 'readFilesAgain'>,
) {
    for (const siteEngine of engines) {
        const { settings, sortsMembers } = siteEngine.manifest;
        if (!settings && !sortsMembers) {
            continue;
        }

        const read = (): SettingValues => ({
            ...(settings && readValues(settings, configuration)),
            ...(sortsMembers && { memberOrder: readMemberOrder(configuration) }),
        });
        let lastSettingsText: string | undefined;
        followValues(configuration, read, values => {
            siteEngine.engine.configure(values).catch((error: unknown) => console.error(error));

            // refreshes or reads right after the call because the engine runs `configure` before the reads that follow
            const settingsText = JSON.stringify({ ...values, memberOrder: undefined });
            if (settingsText !== lastSettingsText) {
                lastSettingsText = settingsText;
                openFiles.refreshFiles(siteEngine);
            } else {
                documents.readFilesAgain(openFiles.files.filter(file => file.siteEngine === siteEngine));
            }
        });
    }
}
