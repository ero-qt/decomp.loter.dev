import type { Description } from '#contract/engine';

export type Facts = Description['facts'];

interface Sprite {
    name: string | null;
    width: number;
    height: number;
    /** The count of the images, or `null` for a Flash, Spine or vector sprite. */
    frames: number | null;
}

interface Sound {
    name: string | null;
    /** The extension of the file that the sound comes from, like `.ogg`. */
    type: string | null;
    file: string | null;
}

interface Font {
    name: string | null;
    /** The name of the typeface, like `Arial`. */
    fontName: string | null;
    size: number | null;
}

/** A game's resources without code. The rows of a type with a list of strings only show the resource's name. */
export interface ResourceLists {
    sprites: Sprite[];
    backgrounds: (string | null)[];
    sounds: Sound[];
    fonts: Font[];
    paths: (string | null)[];
    shaders: (string | null)[];
    sequences: (string | null)[];
    animationCurves: (string | null)[];
    particleSystems: (string | null)[];
    extensions: (string | null)[];
}

/** A resource with the texts of its row and its description. */
export interface ListedResource {
    name: string | null;
    detail: string;
    facts: Facts;
}

function listName(name: string | null): ListedResource {
    return { name, detail: '', facts: [] };
}

function listSprite({ name, width, height, frames }: Sprite): ListedResource {
    const size = `${width} x ${height}`;
    if (frames === null) {
        return { name, detail: size, facts: [['size', size]] };
    }

    return { name, detail: frames === 1 ? size : `${size}, ${frames} frames`, facts: [['size', size], ['frames', String(frames)]] };
}

function listSound({ name, type, file }: Sound): ListedResource {
    if (!file) {
        return listName(name);
    }

    const repeatsName = name !== null && (file === name || file === `${name}${type ?? ''}`);

    return { name, detail: repeatsName ? '' : file, facts: [['file', file]] };
}

function listFont({ name, fontName, size }: Font): ListedResource {
    const font = [fontName, size].filter(Boolean).join(' ');

    return { name, detail: font, facts: font === '' ? [] : [['font', font]] };
}

/**
 * Lists the folder of each type of resource with the resources in it. Puts the backgrounds of a game since GameMaker
 * Studio 2 into the folder `Tile Sets` because those versions only use a background for tiles.
 */
export function listResourceFolders(resources: ResourceLists, isBeforeStudio2: boolean): [name: string, resources: ListedResource[]][] {
    return [
        ['Sprites', resources.sprites.map(listSprite)],
        [isBeforeStudio2 ? 'Backgrounds' : 'Tile Sets', resources.backgrounds.map(listName)],
        ['Sounds', resources.sounds.map(listSound)],
        ['Fonts', resources.fonts.map(listFont)],
        ['Paths', resources.paths.map(listName)],
        ['Shaders', resources.shaders.map(listName)],
        ['Sequences', resources.sequences.map(listName)],
        ['Animation Curves', resources.animationCurves.map(listName)],
        ['Particle Systems', resources.particleSystems.map(listName)],
        ['Extensions', resources.extensions.map(listName)],
    ];
}
