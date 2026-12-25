import { expect, test } from 'bun:test';
import { nameEvent } from './events';

const objects = ['obj_player', 'obj_enemy', null];

test.each([
    [0, 0, 'Create'],
    [1, 0, 'Destroy'],
    [2, 11, 'Alarm 11'],
    [3, 0, 'Step'],
    [3, 1, 'Begin Step'],
    [3, 2, 'End Step'],
    [4, 1, 'Collision with obj_enemy'],
    [5, 37, 'Key Down - Left'],
    [6, 4, 'Left Pressed'],
    [6, 28, 'Joystick 1 Button 8'],
    [6, 31, 'Joystick 2 Left'],
    [6, 53, 'Global Left Pressed'],
    [6, 60, 'Mouse Wheel Up'],
    [7, 0, 'Outside Room'],
    [7, 10, 'User Event 0'],
    [7, 25, 'User Event 15'],
    [7, 47, 'Outside View 7'],
    [7, 50, 'Intersect View 0 Boundary'],
    [7, 62, 'Async - HTTP'],
    [7, 75, 'Async - System'],
    [8, 0, 'Draw'],
    [8, 64, 'Draw GUI'],
    [8, 65, 'Window Resize'],
    [8, 77, 'Post-Draw'],
    [9, 65, 'Key Press - A'],
    [9, 48, 'Key Press - 0'],
    [9, 1, 'Key Press - Any Key'],
    [10, 123, 'Key Up - F12'],
    [10, 105, 'Key Up - Numpad 9'],
    [11, 0, 'Trigger'],
    [12, 0, 'Clean Up'],
    [13, 5, 'Flick'],
    [13, 69, 'Global Flick'],
    [14, 0, 'Pre-Create'],
])('event of the type %i with the subtype %i is %s', (type, subtype, name) => {
    expect(nameEvent(type, subtype, objects)).toBe(name);
});

test("an event with a subtype or a type that GameMaker doesn't have gets the number", () => {
    expect(nameEvent(7, 77, objects)).toBe('Other 77');
    expect(nameEvent(3, 9, objects)).toBe('Step 9');
    expect(nameEvent(9, 200, objects)).toBe('Key Press 200');
    expect(nameEvent(0, 1, objects)).toBe('Create 1');
    expect(nameEvent(15, 3, objects)).toBe('Event 15 3');
});

test("a collision with an object that the game doesn't have or that doesn't have a name gets the object's number", () => {
    expect(nameEvent(4, 2, objects)).toBe('Collision 2');
    expect(nameEvent(4, 57, objects)).toBe('Collision 57');
});
