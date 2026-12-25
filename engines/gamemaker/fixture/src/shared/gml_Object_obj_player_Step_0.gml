steps += 1;
if (keyboard_check(vk_left))
{
    x -= 4;
}
if (steps > 100)
{
    scr_damage(id, 3);
}
