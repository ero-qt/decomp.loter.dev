is_alive = true;

function flash(arg0)
{
    is_alive = arg0;
}

with (other)
{
    flash(1);
}
if (is_alive)
{
    flash(2);
    is_alive = false;
}
