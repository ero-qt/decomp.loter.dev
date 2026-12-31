function Menu(arg0, arg1 = 
{
    size: 8
}) constructor
{
    static count = function()
    {
        return 1;
    };
    
    size = arg1;
    state = UnknownEnum.Value_3;
}

function close_menu(arg0)
{
    if (arg0)
    {
        var delay = 5;
    }
    if (arg0 > 1)
    {
        on_close = function()
        {
            close_menu(1);
        };
    }
    else if (arg0 > 2)
    {
        close_menu(2);
    }
    else
    {
        close_menu(3);
    }
    if (arg0 > 3)
    {
        close_menu(4);
    }
    else
    {
        close_menu(5);
    }
    for (var i = 0; i < 3; i++)
    {
        close_menu(i);
    }
    repeat (2)
    {
        close_menu(6);
    }
    do
    {
        arg0 -= 1;
    }
    until (arg0 < 0);
    while (arg0 < 3)
    {
        arg0 += 1;
    }
    switch (arg0)
    {
        case UnknownEnum.Value_3:
            close_menu(7);
            break;
        default:
            close_menu(8);
    }
    try
    {
        close_menu(9);
    }
    catch (_error)
    {
        close_menu(_error);
    }
    return new Menu(1);
}

enum UnknownEnum
{
    Value_3 = 3
}
