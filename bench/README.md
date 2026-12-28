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
  1–6; the weights of the weighted sum are the published ones, not tuned here. The results below come from seeds that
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

## Results of the interest model (0.3.0) against the weighted sum (0.2.0)

Seeds 301–320, learning also from "Not interested":

| Scenario          |     Enjoyment | Rejections/1000 | Topics top 10 | Authors top 10 |   New authors |      Cheaters |
| ----------------- | ------------: | --------------: | ------------: | -------------: | ------------: | ------------: |
| `general`         | +15.8 % ± 1.7 |     15.7 → 13.4 |     6.5 → 5.3 |      8.3 → 7.1 | 10.9 → 13.6 % |               |
| `one-section`     | +19.3 % ± 1.5 |     19.0 → 14.2 |     5.2 → 4.1 |      8.6 → 7.5 | 10.9 → 13.7 % |               |
| `small`           |  +4.9 % ± 0.9 |     17.0 → 15.5 |     7.0 → 6.3 |      7.7 → 6.9 |  8.8 → 10.6 % |               |
| `cold-start`      |  +5.7 % ± 1.3 |     16.0 → 15.5 |     6.2 → 5.5 |      7.5 → 6.8 |   8.0 → 8.1 % |               |
| `changing-tastes` | +16.4 % ± 1.5 |     14.5 → 12.4 |     6.4 → 5.3 |      8.2 → 7.0 | 12.4 → 17.8 % |               |
| `tag-stuffing`    | +16.2 % ± 1.6 |     16.0 → 13.8 |     6.8 → 5.8 |      8.3 → 7.1 | 11.0 → 13.8 % | 22.9 → 12.1 % |
| `bought-likes`    | +15.2 % ± 1.6 |     15.7 → 13.1 |     6.5 → 5.4 |      8.3 → 7.1 | 10.9 → 13.7 % | 15.0 → 15.5 % |
| `quiet`           |  +7.6 % ± 1.9 |     17.2 → 13.5 |     6.9 → 6.3 |      8.9 → 8.0 | 13.1 → 13.8 % |               |
| `silent`          |  +8.0 % ± 1.7 |     17.9 → 16.3 |     7.4 → 7.0 |      9.1 → 8.2 | 13.4 → 14.4 % |               |
| `picky`           | +19.5 % ± 1.4 |     16.2 → 14.4 |     6.3 → 5.2 |      8.1 → 6.9 | 10.8 → 13.6 % |               |
| `no-fatigue`      | +19.7 % ± 1.8 |     15.7 → 13.2 |     6.4 → 5.3 |      8.2 → 7.1 | 10.9 → 13.6 % |               |

The price is variety: about one topic and one author fewer among the first ten. And it does not fix bought likes: those
have to be caught before the counters reach the ranker.
