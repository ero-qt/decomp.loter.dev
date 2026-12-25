handler = write_score;
script_execute(write_score, 2);
global.hero = obj_player;
global.marks[1] = global.marks[0];
global.combo ??= 1;
