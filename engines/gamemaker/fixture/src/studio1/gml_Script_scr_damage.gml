var target = argument0;
var total = argument1 * 2;
if (target.hp > total)
{
    target.hp -= total;
    scr_announce("héllo ✓", total);
}
else
{
    for (var i = 0; i < 10; i++)
    {
        instance_create(target.x + i, target.y, obj_player);
    }
}
return target.hp;
