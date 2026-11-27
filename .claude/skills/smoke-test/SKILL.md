---
name: smoke-test
description: Test that the recipe server is running correctly by hitting key API endpoints and reporting pass/fail for each
disable-model-invocation: true
---

Run a quick smoke test against the local recipe server. Use the Bash tool to run each curl command below, then summarize results as a clear pass/fail table.

**Before testing**: Check if the server is listening on port 3000:
```bash
curl -s -o /dev/null -w "%{http_code}" http://localhost:3000/api/recipes
```
If you get "Connection refused" or a non-2xx code on that first check, stop and tell the user to run `npm start` first.

**Tests to run**:

1. `GET /api/recipes` — expect 200, body is a JSON array
```bash
curl -s -w "\nSTATUS:%{http_code}" http://localhost:3000/api/recipes
```

2. `GET /api/meal-plans` — expect 200, body is a JSON array
```bash
curl -s -w "\nSTATUS:%{http_code}" http://localhost:3000/api/meal-plans
```

3. `POST /api/list` with an empty recipe list — expect 400 (rejected before any API call)
```bash
curl -s -w "\nSTATUS:%{http_code}" -X POST http://localhost:3000/api/list \
  -H "Content-Type: application/json" \
  -d '{"ids":[]}'
```

Also `GET /api/list` — expect 200, body `{"list": ...}` (null if none has been made).

4. `GET /api/export` — expect 200, body is a JSON array
```bash
curl -s -w "\nSTATUS:%{http_code}" http://localhost:3000/api/export
```

5. `GET /api/health` — expect 200, body `{"ok":true}`
```bash
curl -s -w "\nSTATUS:%{http_code}" http://localhost:3000/api/health
```

**Output format**: Show a table with columns: Endpoint | Expected | Got | Result (PASS/FAIL). Flag any unexpected status with a brief explanation.
