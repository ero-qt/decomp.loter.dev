function text_width(arg0)
{
    return string_length(arg0) * 8;
}

function text_center(arg0)
{
    global.last_text = arg0;
    return text_width(arg0) / 2;
}
