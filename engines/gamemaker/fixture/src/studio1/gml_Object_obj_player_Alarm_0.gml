if (script_exists(scr_announce))
{
    steps = global.lives_left;
    sprite_index = spr_enemy;
    global.marks[1, 2] = steps;
}
