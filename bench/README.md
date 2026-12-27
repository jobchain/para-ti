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
  have no topic and another 15 % have a wrong one.
- **Same luck for everybody.** Every random draw is a hash of the seed, the person and the post, so two rankers that show
  the same post to the same person get the same answer.
- **People who do not think like the ranker.** In the `picky` scenario people decide with a different rule, so that a
  model cannot win only because it has the same shape as the simulator.
- **Tune with some worlds, report others.** Constants were tried on seeds 1–6; the default seeds (101–120) were only used
  for the results below. Keep it that way: if you tune on the reported seeds, choose new ones.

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

Seeds 101–120, learning also from "Not interested":

| Scenario          | Enjoyment       | Rejections/1000 | Topics top 10 | New authors    | Cheaters        |
| ----------------- | --------------: | --------------: | ------------: | -------------: | --------------: |
| `general`         | +14.3 % ± 1.5   | 16.1 → 12.9     | 6.4 → 5.5     | 9.6 → 12.1 %   |                 |
| `one-section`     | +18.6 % ± 1.2   | 19.4 → 14.3     | 5.2 → 4.3     | 10.2 → 12.8 %  |                 |
| `small`           | +4.7 % ± 0.5    | 17.7 → 15.7     | 6.9 → 6.2     | 9.6 → 11.3 %   |                 |
| `cold-start`      | +8.1 % ± 1.1    | 16.3 → 15.3     | 6.2 → 5.5     | 7.2 → 7.4 %    |                 |
| `changing-tastes` | +15.5 % ± 1.9   | 15.3 → 12.2     | 6.3 → 5.5     | 10.8 → 15.0 %  |                 |
| `tag-stuffing`    | +14.7 % ± 1.2   | 16.2 → 13.5     | 6.7 → 5.8     | 9.5 → 12.3 %   | 19.1 → 9.6 %    |
| `bought-likes`    | +13.8 % ± 1.5   | 16.0 → 13.0     | 6.5 → 5.5     | 9.7 → 12.1 %   | 13.9 → 14.3 %   |
| `picky`           | +17.1 % ± 1.3   | 17.0 → 13.8     | 6.2 → 5.4     | 9.7 → 11.9 %   |                 |
| `no-fatigue`      | +17.1 % ± 1.4   | 16.1 → 13.1     | 6.4 → 5.4     | 9.6 → 12.0 %   |                 |

The price is variety: about one topic and one author fewer among the first ten. And it does not fix bought likes: those
have to be caught before the counters reach the ranker.
