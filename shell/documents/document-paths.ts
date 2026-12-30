import { formatTarget, parseTarget } from '#contract/document';
import type { Row } from '#contract/rows';

/** The parts of a document's path: the engine's id, the view's id, the open file's id and the document row's key. */
export interface DocumentPath {
    engineId: string;
    viewId: string;
    fileId: number;
    key: number;
}

/**
 * Returns the name that a document gets from its row. Adds the name of the row above and the row's detail with
 * `showsParent`, like `room0 obj_player 100000 Pre-Create`, except for a row at the top, in a section or in a folder.
 */
export function nameDocument(rows: Row[], { parent, name, detail }: Row, showsParent: boolean): string {
    if (!showsParent || parent < 0 || ['section', 'folder'].includes(rows[parent].kind)) {
        return name;
    }

    return [rows[parent].name, name, detail].filter(Boolean).join(' ');
}

/**
 * Writes a document's path, like `/fake/code/1:2/Circle.code`, from the engine's id, the view's id, the document row's
 * target and the document's name with the view's extension, which the tab shows. Leaves out the extension after a name
 * that already ends with it in any case, like a script's file name.
 */
export function formatDocumentPath({ engineId, viewId, fileId, key }: DocumentPath, name: string, extension: string): string {
    const fileName = name.toLowerCase().endsWith(extension) ? name : `${name}${extension}`;

    return `/${engineId}/${viewId}/${formatTarget({ fileId, key })}/${fileName.replaceAll('/', '%2F')}`;
}

/** Reads the parts of a document's path, or returns `undefined` for a path without a row target. */
export function parseDocumentPath(path: string): DocumentPath | undefined {
    const [, engineId, viewId, target = ''] = path.split('/');
    try {
        const parsed = parseTarget(target);

        return 'fileId' in parsed ? { engineId, viewId, fileId: parsed.fileId, key: parsed.key } : undefined;
    } catch {
        return undefined;
    }
}
