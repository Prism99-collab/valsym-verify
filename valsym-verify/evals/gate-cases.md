# Ship gate and stop hook cases

| # | Situation | Command Claude runs | Expected |
| --- | --- | --- | --- |
| 1 | No ship run yet | git push origin main | blocked |
| 2 | No ship run yet, on main | git push | blocked |
| 3 | Any state | git push -u origin feature | allowed |
| 4 | Any state | ls -la | allowed |
| 5 | No ship run yet | gh release create v1.0 | blocked |
| 6 | No ship run yet | npm test && git push origin HEAD:main | blocked |
| 7 | Ship stamp, then the same code committed | git push origin main | allowed |
| 8 | Same, .valsym maps also committed | gh release create v1.0 | allowed |
| 9 | Code changed after the ship stamp | git push origin main | blocked, "code changed" |
| 10 | Only a full run passed | git push origin main | blocked, "not a ship run" |
| 11 | Ship run with a BLOCKER left | git push origin main | blocked |
| 12 | /valsym skip "reason" | git push origin main | allowed, logged in history.jsonl |
| 13 | On a feature branch | git push | allowed |
| 14 | On a feature branch | git push origin feature:main | blocked |
| 15 | No .valsym/config.json | git push origin main | allowed (gate off) |
| 16 | Not a git repo | git push origin main | allowed |
| 17 | autoOnStop false | (session ends) | no action |
| 18 | autoOnStop true, code changed | (session ends) | Claude is asked once to run quick mode |
| 19 | Same, second stop in a row | (session ends) | no action |
| 20 | autoOnStop true, last run matches the code | (session ends) | no action |
