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
- **Both know the same facts.** Posts served (read or not), reactions and follows. Each model makes of them what it can:
  the weighted sum has no use for how often a topic was shown, and that is precisely the difference.
- **Watch time is a poor clue, on purpose.** People look for about two and a half times longer at what they enjoy, but the
  time also depends on the length of the post (some topics and authors go for long ones), on how slowly each person reads
  and on plain chance; some stay on what annoys them, and 3 % of the time the phone is left open. These sizes are
  invented. In `useless-time` it says nothing at all, and in `clickbait` 15 % of the authors hold the attention without
  being enjoyed: there one sees what trusting it costs.
- **Same luck for everybody.** Every random draw is a hash of the seed, the person and the post, so two rankers that show
  the same post to the same person get the same answer.
- **People who do not think like the ranker.** In the `picky` scenario people decide with a different rule, so that a
  model cannot win only because it has the same shape as the simulator.
- **Tune with some worlds, report others.** The constants of the interest model were tried in this simulator, on seeds
  1–6, and those of watch time on seeds 1–30; the weights of the weighted sum are the published ones, not tuned here. The results below come from seeds that
  were not used before. Keep it that way: if you tune on the reported seeds, choose new ones.
- **People who barely react.** In `quiet` people give ten times fewer likes, comments and saves; in `silent`, moreover,
  half of them never answer anything. A model that only works with enthusiasts would show it there.
- **What it does not simulate.** Subscriptions and "See less of @author": only the tests cover them.

## Columns

| Column            | Meaning                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| `enjoyment`       | average probability that people enjoy what they look at (lower when a topic is repeated)            |
| `vs baseline %`   | paired difference with the baseline and its 95 % interval over the worlds                            |
| `rejections/1000` | posts per 1000 looked at that annoy enough for a "Not interested", whether or not they say so (in `silent`, half never do) |
| `topics top10`, `authors top10` | different topics and authors among the first ten                                       |
| `new authors %`   | share of what is looked at written by authors who joined during the run                             |
| `cheaters %`      | the same for authors who tag everything or buy likes                                                 |

`newest` is the plain chronological order and `perfect` a ranker that knows the hidden tastes: the room there is.

## Results of the interest model against the weighted sum (0.2.0)

Seeds 401–420, learning also from "Not interested" and from watch time. "Of which, watch time" is the paired difference
with the same model without it. With three figures, the middle one is the model without watch time:

| Scenario          |     Enjoyment | Of which, watch time |    Rejections/1000 | Topics top 10 | Authors top 10 |   New authors |             Cheaters |
| ----------------- | ------------: | -------------------: | -----------------: | ------------: | -------------: | ------------: | -------------------: |
| `general`         | +17.2 % ± 1.0 |         +2.2 % ± 1.0 | 15.7 → 13.0 → 13.1 |   6.34 → 5.45 |    8.28 → 7.02 | 10.2 → 13.5 % |                      |
| `one-section`     | +19.7 % ± 1.1 |         +0.7 % ± 0.7 | 17.8 → 13.6 → 13.7 |   5.22 → 4.23 |    8.68 → 7.52 | 10.9 → 13.4 % |                      |
| `small`           |  +5.8 % ± 0.7 |         +0.8 % ± 0.4 | 17.1 → 15.5 → 15.7 |   7.11 → 6.59 |    7.76 → 7.03 |   7.8 → 9.8 % |                      |
| `cold-start`      | +10.5 % ± 1.4 |         +2.1 % ± 0.7 | 16.8 → 15.3 → 15.2 |   6.22 → 5.57 |    7.50 → 6.81 |   6.8 → 7.3 % |                      |
| `changing-tastes` | +16.4 % ± 1.4 |         +1.3 % ± 1.0 | 14.7 → 12.2 → 12.3 |   6.34 → 5.46 |    8.16 → 6.92 | 11.2 → 16.5 % |                      |
| `tag-stuffing`    | +16.7 % ± 1.2 |         +1.4 % ± 1.2 | 16.1 → 13.3 → 13.4 |   6.67 → 5.91 |    8.33 → 7.07 | 10.3 → 13.6 % | 20.0 → 10.7 → 11.2 % |
| `bought-likes`    | +16.5 % ± 1.2 |         +1.9 % ± 0.9 | 15.8 → 13.0 → 13.2 |   6.39 → 5.49 |    8.32 → 7.08 | 10.3 → 13.7 % | 12.4 → 12.7 → 13.8 % |
| `clickbait`       | +17.4 % ± 1.1 |         +2.3 % ± 1.0 | 15.7 → 13.0 → 13.2 |   6.34 → 5.45 |    8.28 → 7.02 | 10.2 → 13.6 % | 14.8 → 14.4 → 15.1 % |
| `quiet`           | +16.3 % ± 1.5 |         +8.5 % ± 1.9 | 17.8 → 13.8 → 13.8 |   6.91 → 6.44 |    8.92 → 7.94 | 12.0 → 13.2 % |                      |
| `silent`          | +16.8 % ± 1.3 |         +9.5 % ± 1.7 | 18.1 → 16.1 → 17.3 |   7.40 → 6.53 |    9.06 → 8.09 | 12.3 → 13.4 % |                      |
| `quiet-clickbait` | +15.5 % ± 1.5 |         +7.6 % ± 2.0 | 17.8 → 13.8 → 13.7 |   6.91 → 6.41 |    8.92 → 7.96 | 12.0 → 13.2 % | 14.7 → 14.6 → 16.8 % |
| `picky`           | +19.9 % ± 1.1 |         +1.4 % ± 0.8 | 16.9 → 14.1 → 14.0 |   6.21 → 5.33 |    8.10 → 6.87 | 10.4 → 13.6 % |                      |
| `no-fatigue`      | +20.1 % ± 1.2 |         +1.1 % ± 1.1 | 15.7 → 13.1 → 13.1 |   6.30 → 5.38 |    8.25 → 7.02 | 10.2 → 13.5 % |                      |
| `useless-time`    | +16.3 % ± 1.1 |         +1.2 % ± 0.7 | 15.7 → 13.0 → 13.1 |   6.34 → 5.48 |    8.28 → 7.03 | 10.2 → 13.4 % |                      |

What the table says, good and bad:

- **Watch time helps where reactions are few**: a lot in `silent`, `quiet` and `quiet-clickbait`, one or two points in
  most of the others.
- **Part of that gain is not about time.** In `useless-time` the clock says nothing about enjoyment and the model still
  gains 1.2 %, against 2.2 % in `general`: with people who react normally, about half of the gain does not come from
  what the time says. Our guess, not tested, is that more evidence steadies the estimates.
- **It gives cheaters a little more room.** Compared with the model without watch time they are seen more in the four
  scenarios that have them, and most in `quiet-clickbait` (14.6 → 16.8 %), where authors hold the attention without being
  enjoyed. People enjoy the feed more even so, but it is a real cost.
- **In `silent` it undoes part of what "Not interested" had saved** in rejections, although they stay below the weighted
  sum.
- **The price of the interest model is variety**: about one topic and one author fewer among the first ten.
- **It does not fix bought likes**: those have to be caught before the counters reach the ranker.
