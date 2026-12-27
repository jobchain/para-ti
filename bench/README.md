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
- **Same luck for everybody.** Every random draw is a hash of the seed, the person and the post, so two rankers that show
  the same post to the same person get the same answer.
- **People who do not think like the ranker.** In the `picky` scenario people decide with a different rule, so that a
  model cannot win only because it has the same shape as the simulator.
- **Tune with some worlds, report others.** The constants of the interest model were tried in this simulator, on seeds
  1–6; the weights of the weighted sum are the published ones, not tuned here. The results below come from seeds that
  were not used before. Keep it that way: if you tune on the reported seeds, choose new ones.
- **People who barely react.** In `quiet` and `silent` there are ten times fewer reactions: a model that only works with
  enthusiasts would show it there.

## Columns

| Column            | Meaning                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| `enjoyment`       | average probability that people enjoy what they look at (lower when a topic is repeated)            |
| `vs baseline %`   | paired difference with the baseline and its 95 % interval over the worlds                            |
| `rejections/1000` | "Not interested" expected per 1000 posts looked at                                                   |
| `topics top10`, `authors top10` | different topics and authors among the first ten                                       |
| `new authors %`   | share of what is looked at written by authors who joined during the run                             |
| `cheaters %`      | the same for authors who tag everything or buy likes                                                 |

`newest` is the plain chronological order and `perfect` a ranker that knows the hidden tastes: the room there is.

## Results of the interest model (0.3.0) against the weighted sum (0.2.0)

Seeds 201–220, learning also from "Not interested":

| Scenario          |     Enjoyment | Rejections/1000 | Topics top 10 | Authors top 10 |   New authors |      Cheaters |
| ----------------- | ------------: | --------------: | ------------: | -------------: | ------------: | ------------: |
| `general`         | +15.1 % ± 1.9 |     16.0 → 13.4 |     6.5 → 5.3 |      8.3 → 7.1 | 11.0 → 14.0 % |               |
| `one-section`     | +19.6 % ± 1.4 |     19.4 → 14.5 |     5.3 → 4.1 |      8.6 → 7.4 | 11.7 → 14.6 % |               |
| `small`           |  +4.4 % ± 0.6 |     16.4 → 15.1 |     7.0 → 6.3 |      7.8 → 6.9 | 10.8 → 12.9 % |               |
| `cold-start`      |  +8.8 % ± 1.4 |     16.5 → 15.4 |     6.3 → 5.6 |      7.5 → 6.8 |   7.4 → 7.4 % |               |
| `changing-tastes` | +17.5 % ± 1.5 |     14.8 → 12.9 |     6.5 → 5.3 |      8.2 → 7.0 | 12.2 → 16.8 % |               |
| `tag-stuffing`    | +14.4 % ± 1.6 |     16.1 → 13.8 |     6.8 → 5.8 |      8.3 → 7.1 | 11.0 → 14.3 % | 21.5 → 11.8 % |
| `bought-likes`    | +15.7 % ± 1.9 |     16.1 → 13.5 |     6.5 → 5.3 |      8.3 → 7.1 | 11.2 → 14.1 % | 14.6 → 14.7 % |
| `quiet`           |  +9.2 % ± 1.5 |     17.7 → 16.2 |     6.9 → 6.3 |      8.8 → 7.9 | 13.3 → 14.0 % |               |
| `silent`          |  +8.7 % ± 1.1 |     18.3 → 17.4 |     7.3 → 6.9 |      9.0 → 8.1 | 13.5 → 14.3 % |               |
| `picky`           | +20.1 % ± 1.4 |     17.0 → 14.6 |     6.3 → 5.2 |      8.1 → 6.8 | 11.1 → 13.9 % |               |
| `no-fatigue`      | +18.9 % ± 2.2 |     15.9 → 13.3 |     6.4 → 5.2 |      8.2 → 7.0 | 10.9 → 14.1 % |               |

The price is variety: about one topic and one author fewer among the first ten. And it does not fix bought likes: those
have to be caught before the counters reach the ranker.
