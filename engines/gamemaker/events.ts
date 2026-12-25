// the names of the keys other than letters, digits, numpad digits and function keys, by the key's number
const keyNames: Record<number, string> = {
    0: 'No Key',
    1: 'Any Key',
    8: 'Backspace',
    9: 'Tab',
    13: 'Enter',
    16: 'Shift',
    17: 'Control',
    18: 'Alt',
    19: 'Pause',
    20: 'Caps Lock',
    27: 'Escape',
    32: 'Space',
    33: 'Page Up',
    34: 'Page Down',
    35: 'End',
    36: 'Home',
    37: 'Left',
    38: 'Up',
    39: 'Right',
    40: 'Down',
    44: 'Print Screen',
    45: 'Insert',
    46: 'Delete',
    106: 'Numpad *',
    107: 'Numpad +',
    109: 'Numpad -',
    110: 'Numpad .',
    111: 'Numpad /',
    144: 'Num Lock',
    145: 'Scroll Lock',
    160: 'Left Shift',
    161: 'Right Shift',
    162: 'Left Control',
    163: 'Right Control',
    164: 'Left Alt',
    165: 'Right Alt',
    186: ';',
    187: '=',
    188: ',',
    189: '-',
    190: '.',
    191: '/',
    192: '`',
    219: '[',
    220: '\\',
    221: ']',
    222: "'",
};

function nameKey(key: number): string | undefined {
    // the numbers of the letters and digits are their character codes
    if ((key >= 48 && key <= 57) || (key >= 65 && key <= 90)) {
        return String.fromCharCode(key);
    }
    if (key >= 96 && key <= 105) {
        return `Numpad ${key - 96}`;
    }
    if (key >= 112 && key <= 135) {
        return `F${key - 111}`;
    }

    return keyNames[key];
}

// makes a record of the names, whose numbers count up from the first number
function numberFrom(first: number, ...names: string[]): Record<number, string> {
    return Object.fromEntries(names.map((name, index) => [first + index, name]));
}

function numberJoystick(joystick: number, first: number): Record<number, string> {
    const buttons = Array.from({ length: 8 }, (_, index) => `Joystick ${joystick} Button ${index + 1}`);

    return {
        ...numberFrom(first, ...['Left', 'Right', 'Up', 'Down'].map(direction => `Joystick ${joystick} ${direction}`)),
        // skips a number between the directions and the buttons, as GameMaker does
        ...numberFrom(first + 5, ...buttons),
    };
}

const mouseNames = {
    ...numberFrom(0, 'Left Down', 'Right Down', 'Middle Down', 'No Button', 'Left Pressed', 'Right Pressed', 'Middle Pressed'),
    ...numberFrom(7, 'Left Released', 'Right Released', 'Middle Released', 'Mouse Enter', 'Mouse Leave'),
    ...numberJoystick(1, 16),
    ...numberJoystick(2, 31),
    ...numberFrom(50, 'Global Left Down', 'Global Right Down', 'Global Middle Down'),
    ...numberFrom(53, 'Global Left Pressed', 'Global Right Pressed', 'Global Middle Pressed'),
    ...numberFrom(56, 'Global Left Released', 'Global Right Released', 'Global Middle Released'),
    ...numberFrom(60, 'Mouse Wheel Up', 'Mouse Wheel Down'),
};

const otherNames = {
    ...numberFrom(0, 'Outside Room', 'Intersect Boundary', 'Game Start', 'Game End', 'Room Start', 'Room End', 'No More Lives'),
    ...numberFrom(7, 'Animation End', 'Path Ended', 'No More Health'),
    ...numberFrom(10, ...Array.from({ length: 16 }, (_, index) => `User Event ${index}`)),
    ...numberFrom(40, ...Array.from({ length: 8 }, (_, index) => `Outside View ${index}`)),
    ...numberFrom(50, ...Array.from({ length: 8 }, (_, index) => `Intersect View ${index} Boundary`)),
    ...numberFrom(58, 'Animation Update', 'Animation Event'),
    ...numberFrom(60, 'Async - Image Loaded', 'Async - Audio Loaded', 'Async - HTTP', 'Async - Dialog'),
    ...numberFrom(66, 'Async - In-App Purchase', 'Async - Cloud', 'Async - Networking', 'Async - Steam', 'Async - Social'),
    ...numberFrom(71, 'Async - Push Notification', 'Async - Save/Load', 'Async - Audio Recording', 'Async - Audio Playback'),
    ...numberFrom(75, 'Async - System'),
};

const drawNames = {
    ...numberFrom(0, 'Draw'),
    ...numberFrom(64, 'Draw GUI', 'Window Resize'),
    ...numberFrom(72, 'Draw Begin', 'Draw End', 'Draw GUI Begin', 'Draw GUI End', 'Pre-Draw', 'Post-Draw'),
};

const gestures = [
    'Tap',
    'Double Tap',
    'Drag Start',
    'Dragging',
    'Drag End',
    'Flick',
    'Pinch Start',
    'Pinch In',
    'Pinch Out',
    'Pinch End',
    'Rotate Start',
    'Rotating',
    'Rotate End',
];
const gestureNames = { ...numberFrom(0, ...gestures), ...numberFrom(64, ...gestures.map(gesture => `Global ${gesture}`)) };

/** A type of events, like `Mouse`, with the function that returns the whole name of a subtype, like `Left Pressed`. */
interface EventType {
    name: string;
    nameSubtype(subtype: number, objectNames: (string | null)[]): string | undefined;
}

function makeType(name: string, subtypes: Record<number, string>): EventType {
    return { name, nameSubtype: subtype => subtypes[subtype] };
}

function makeKeyType(name: string): EventType {
    return {
        name,
        nameSubtype(subtype) {
            const key = nameKey(subtype);

            return key && `${name} - ${key}`;
        },
    };
}

// the types in the order of their numbers
const eventTypes: EventType[] = [
    makeType('Create', { 0: 'Create' }),
    makeType('Destroy', { 0: 'Destroy' }),
    { name: 'Alarm', nameSubtype: subtype => `Alarm ${subtype}` },
    makeType('Step', { 0: 'Step', 1: 'Begin Step', 2: 'End Step' }),
    {
        name: 'Collision',
        nameSubtype(subtype, objectNames) {
            const other = objectNames[subtype];

            return other ? `Collision with ${other}` : undefined;
        },
    },
    makeKeyType('Key Down'),
    makeType('Mouse', mouseNames),
    makeType('Other', otherNames),
    makeType('Draw', drawNames),
    makeKeyType('Key Press'),
    makeKeyType('Key Up'),
    makeType('Trigger', { 0: 'Trigger' }),
    makeType('Clean Up', { 0: 'Clean Up' }),
    makeType('Gesture', gestureNames),
    makeType('Pre-Create', { 0: 'Pre-Create' }),
];

/**
 * Returns the name that GameMaker shows for an object's event, like `Key Press - Left`, or the type with the subtype's
 * number when GameMaker doesn't have the subtype. A collision has the other object's index as its subtype.
 */
export function nameEvent(type: number, subtype: number, objectNames: (string | null)[]): string {
    const eventType = eventTypes[type];
    if (!eventType) {
        return `Event ${type} ${subtype}`;
    }

    return eventType.nameSubtype(subtype, objectNames) ?? `${eventType.name} ${subtype}`;
}
