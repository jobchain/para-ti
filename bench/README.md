# Bench

Compares two versions of the ranker in a small simulated social network, day by day: the ranker orders, simulated
people react, and their reactions are what it learns from the next day.

```sh
npm run bench                                    # this version against v0.2.0, every scenario (a few minutes)
npm run bench -- --scenario=picky --seeds=1-10   # one scenario, other worlds
npm run bench -- --baseline=v0.1.0 --jobs=6      # another version, more processes
```

## What it can and cannot tell

It **can** tell that a change breaks something, that it only works in one kind of network, or that it opens the door to
cheating. It **cannot** tell that real people will like the feed more: the people are invented and so are their habits.
A percentage here is not a forecast. Only a comparison with real people can give one.

To keep it honest:

- **The ranker never sees the truth.** Tastes, the real topic and the quality of a post are hidden; 15 % of the posts
  have no topic and another 15 % have a wrong one. The section is always the right one, for both.
- **The baseline, `interest` and `interest+no` know the same facts.** Posts served (read or not), reactions, "Not
  interested" and follows. Each model makes of them what it can: the weighted sum has no use for how often a topic was
  shown, and that is precisely the difference. The weighted sum can also use qualified views, a coarser sign of time
  spent, and here it does not get them: "Enjoyment" compares it with a model that knows the time.
- **`+no+watch` knows more**: which posts were really on screen, for how many seconds and, except in `quiet-no-lengths`,
  the exact length of every post. A real service rarely knows all that. Its advantage is that of having more data, not
  only that of a better formula.
- **Watch time is a poor clue, on purpose.** People look for about two and a half times longer at what they enjoy, but the
  time also depends on the length of the post (some topics and authors go for long ones), on how slowly each person reads
  and on plain chance; some stay on what annoys them, and 3 % of the time the phone is left open. These sizes are
  invented. In `useless-time` it says nothing at all, and in `clickbait` 15 % of the authors write worse posts that hold
  the attention: there one sees what trusting it costs. The model and the simulator both work with the logarithm of the
  time, which makes it a little easier for the model than real life would.
- **Same luck for everybody.** Every random draw is a hash of the seed, the person and the post, so two rankers that show
  the same post to the same person get the same answer.
- **People who do not think like the ranker.** In the `picky` scenario people decide with a different rule, so that a
  model cannot win only because it has the same shape as the simulator.
- **Tune with some worlds, report others.** The constants of the interest model were tried in this simulator, on seeds
  1–6, and those of watch time on seeds 1–30; the weights of the weighted sum are the published ones, not tuned here. The
  results below come from seeds that were not used before. Keep it that way: if you tune on the reported seeds, choose
  new ones.
- **People who barely react.** In `quiet` people give ten times fewer likes, comments and saves; in `silent`, moreover,
  half of them never answer anything. A model that only works with enthusiasts would show it there.
- **What it does not simulate.** Subscriptions and "See less of @author": only the tests cover them.

## Columns

| Column            | Meaning                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| `enjoyment`       | average probability that people enjoy what they look at (lower when a topic is repeated)            |
| `vs baseline %`   | paired difference with the baseline and its 95 % interval over the worlds                            |
| `vs +no %`        | the same for `+no+watch` against `interest+no`: what the time adds, in % of the model without it     |
| `rejections/1000` | posts per 1000 looked at that annoy enough for a "Not interested", whether or not they say so (in `silent`, half never do) |
| `topics top10`, `authors top10` | different topics and authors among the first ten                                       |
| `new authors %`   | share of what is looked at written by authors who joined during the run                             |
| `cheaters %`      | the same for authors who tag everything, buy likes or write clickbait                                |

`newest` is the plain chronological order and `perfect` a ranker that knows the hidden tastes: the room there is.

## Results of the interest model against the weighted sum (0.2.0)

Seeds 501–520, learning also from "Not interested" and from watch time. "Of which, watch time" is the paired difference
with the same model without it. With three figures, the middle one is the model without watch time. An interval that
touches zero means that the bench cannot tell whether there is a difference. Only the enjoyment has its interval here:

| Scenario             |     Enjoyment | Of which, watch time |    Rejections/1000 | Topics top 10 | Authors top 10 |   New authors |             Cheaters |
| -------------------- | ------------: | -------------------: | -----------------: | ------------: | -------------: | ------------: | -------------------: |
| `general`            | +17.9 % ± 1.2 |         +1.6 % ± 0.6 | 15.4 → 13.2 → 13.3 |   6.38 → 5.57 |    8.28 → 7.02 | 10.6 → 13.5 % |                      |
| `one-section`        | +20.5 % ± 1.2 |         +0.5 % ± 0.5 | 18.3 → 13.9 → 13.9 |   5.21 → 4.27 |    8.66 → 7.42 | 11.1 → 14.6 % |                      |
| `small`              |  +6.1 % ± 0.7 |         +1.2 % ± 0.5 | 16.4 → 15.2 → 15.2 |   7.14 → 6.72 |    7.69 → 7.00 | 10.2 → 12.3 % |                      |
| `cold-start`         | +10.7 % ± 1.3 |         +1.9 % ± 0.6 | 16.0 → 15.1 → 15.1 |   6.23 → 5.55 |    7.48 → 6.78 |   7.9 → 8.2 % |                      |
| `changing-tastes`    | +17.7 % ± 1.5 |         +0.7 % ± 1.3 | 15.0 → 12.5 → 12.5 |   6.41 → 5.60 |    8.22 → 6.90 | 11.6 → 16.2 % |                      |
| `tag-stuffing`       | +17.0 % ± 1.4 |         +1.2 % ± 0.7 | 15.7 → 13.6 → 13.7 |   6.74 → 5.99 |    8.33 → 7.02 | 10.7 → 13.5 % | 24.7 → 12.6 → 13.4 % |
| `bought-likes`       | +17.4 % ± 1.1 |         +1.1 % ± 0.8 | 15.6 → 13.2 → 13.3 |   6.40 → 5.59 |    8.31 → 7.08 | 10.5 → 13.3 % | 12.4 → 12.5 → 13.4 % |
| `clickbait`          | +18.2 % ± 1.2 |         +1.4 % ± 0.9 | 15.6 → 13.1 → 13.2 |   6.38 → 5.59 |    8.30 → 7.03 | 10.6 → 13.4 % | 14.0 → 13.2 → 13.7 % |
| `useless-time`       | +16.3 % ± 1.3 |         +0.2 % ± 0.8 | 15.4 → 13.2 → 13.2 |   6.38 → 5.60 |    8.28 → 7.03 | 10.6 → 13.5 % |                      |
| `picky`              | +22.8 % ± 1.3 |         +2.9 % ± 1.0 | 16.7 → 14.4 → 14.3 |   6.24 → 5.37 |    8.09 → 6.78 | 10.4 → 13.1 % |                      |
| `no-fatigue`         | +21.1 % ± 1.3 |         +1.4 % ± 0.8 | 15.5 → 13.0 → 13.2 |   6.34 → 5.48 |    8.25 → 7.00 | 10.5 → 13.6 % |                      |
| `quiet`              | +16.6 % ± 1.1 |         +8.0 % ± 1.4 | 17.7 → 13.7 → 13.9 |   6.88 → 6.43 |    8.91 → 7.92 | 12.4 → 13.3 % |                      |
| `silent`             | +17.1 % ± 1.3 |         +8.1 % ± 1.2 | 17.9 → 16.0 → 16.9 |   7.34 → 6.53 |    9.05 → 8.06 | 12.6 → 13.2 % |                      |
| `quiet-clickbait`    | +15.3 % ± 1.2 |         +6.6 % ± 1.7 | 17.8 → 13.6 → 13.9 |   6.89 → 6.45 |    8.92 → 7.94 | 12.4 → 13.5 % | 15.3 → 14.8 → 16.3 % |
| `quiet-useless-time` |  +8.9 % ± 1.1 |         +0.9 % ± 1.4 | 17.7 → 13.7 → 13.6 |   6.88 → 6.55 |    8.91 → 8.00 | 12.4 → 13.4 % |                      |
| `quiet-no-lengths`   | +14.6 % ± 1.4 |         +6.1 % ± 1.7 | 17.7 → 13.7 → 14.1 |   6.88 → 6.42 |    8.91 → 7.96 | 12.4 → 13.3 % |                      |
| `quiet-3-days`       | +12.3 % ± 1.0 |         +4.0 % ± 1.3 | 17.7 → 13.7 → 13.7 |   6.88 → 6.55 |    8.91 → 7.95 | 12.4 → 13.4 % |                      |

What the table says, good and bad:

- **Watch time helps where reactions are few**: from 6 to 8 % in `quiet`, `silent`, `quiet-clickbait` and
  `quiet-no-lengths`. With people who react normally it adds 3 % at most, and in `one-section` and
  `changing-tastes` the interval touches zero.
- **The gain comes from what the time says.** In `useless-time` and `quiet-useless-time`, where it says nothing, the
  interval includes zero: we see no gain there, and no harm either.
- **How long you keep it matters.** In `quiet-3-days` the time adds half as much as in `quiet`, where it is kept for the
  whole run.
- **Knowing the length of the posts helps, but is not essential**: without it (`quiet-no-lengths`) most of the gain stays.
- **It gives cheaters a little more room.** Compared with the model without watch time they are seen more in three of
  the four scenarios that have them; in `clickbait` the difference is within the noise (0.5 ± 0.5 points). In
  `quiet-clickbait`, where authors hold the attention without being enjoyed, and in `bought-likes` they end up above the
  weighted sum too. People enjoy the feed more even so, but it is a real cost.
- **In `silent` it undoes part of what "Not interested" had saved** in rejections (16.0 → 16.9 per 1000), although they
  stay below the weighted sum. In the rest it hardly moves them.
- **The price of the interest model is variety**: up to one topic and about one author fewer among the first ten. In
  `silent` almost half of the topics lost are due to the watch time (6.91 → 6.53), which also shows fewer new authors there
  (14.1 → 13.2 %); in the other scenarios it leaves the same topics or gives some back (5.25 → 5.57 in `general`).
- **It does not fix bought likes**: those have to be caught before the counters reach the ranker.
