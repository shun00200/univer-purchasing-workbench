# Update the app from the terminal

Start the app with `npm start`, then use another terminal for API requests. The browser UI and the API share the same workspace in SQLite.

## Example: change a required quantity

This reads the current workspace, changes the first product's required quantity to 25, and saves it through the API:

```sh
curl -fsS http://127.0.0.1:4317/api/workspace \
  | node --input-type=module -e '
    let input = "";
    for await (const chunk of process.stdin) input += chunk;
    const { workspace } = JSON.parse(input);
    workspace.items[0].requiredQty = 25;
    console.log(JSON.stringify({ workspace }));
  ' \
  | curl -fsS -X PUT http://127.0.0.1:4317/api/workspace \
      -H 'Content-Type: application/json' --data-binary @-
```

The response contains the saved `workspace` and recalculated purchasing `result`. Reload the browser to see the updated quantity. Use the port selected at startup if it differs from the example.

## Available operations

| Method and route | Purpose |
| --- | --- |
| `GET /api/workspace` | Read the workspace and purchasing totals |
| `PUT /api/workspace` | Save `{ "workspace": ... }` and recalculate purchasing totals |
| `GET /api/plans` | List saved proposals |
| `POST /api/plans` | Create a proposal from `{ "workspace": ..., "name": "...", "reason": "..." }` |
| `POST /api/plans/:id/confirm` | Confirm a valid proposal; send `{}` |
| `DELETE /api/plans/:id` | Delete a proposal; send `{}` |
| `GET /api/plans/:id/csv?supplier=...` | Export a confirmed proposal for a URL-encoded supplier name |

JSON requests use `Content-Type: application/json`. Workspace updates contain the complete workspace; the example starts from the current data so other fields are retained. The server validates purchasing inputs and returns purchasing totals. Stored analysis formulas are evaluated by Univer when the browser loads the workbook.
