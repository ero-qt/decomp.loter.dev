function scr_damage(arg0, arg1)
{
    var total = arg1 * 2;
    if (arg0.hp > total)
    {
        arg0.hp -= total;
        scr_announce("héllo ✓", total);
    }
    else
    {
        for (var i = 0; i < 10; i++)
        {
            instance_create_depth(arg0.x + i, arg0.y, 0, obj_player);
        }
    }
    return arg0.hp;
}
