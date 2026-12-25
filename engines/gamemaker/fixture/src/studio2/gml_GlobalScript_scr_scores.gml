function reset_scores(arg0)
{
    names[0] = arg0;
    global.scores = names;
    global.scores[1] = 0;
    global.totals[arg0] += 1;
    global.rounds++;
    with (arg0)
    {
        global.last_round = global.rounds--;
    }
    
    global.on_reset = function()
    {
        global.resets = global.scores[0];
    };
}
