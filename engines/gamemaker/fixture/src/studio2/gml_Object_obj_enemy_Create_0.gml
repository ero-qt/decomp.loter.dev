hp = 5;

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
