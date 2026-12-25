hp = 5;
sprite_index = spr_enemy;

function take_hit(arg0)
{
    hp -= arg0;
}

on_death = function()
{
    instance_destroy();
};

loot = 
{
    coins: 3
};
