function Shape(arg0) constructor
{
    static area = function()
    {
        return size * size;
    };
    
    size = arg0;
    
    function describe()
    {
        return "function fake()";
    }
}

function Button(arg0) : Shape(arg0) constructor
{
    parts = 
    {
        draw: function()
        {
            draw_text(8, 8, "Button");
        }
    };
    title = describe();
    
    function describe()
    {
        return "Button";
    }
}
