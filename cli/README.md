# Peakclips CLI

Clip long streams and videos into vertical 9:16, 1:1, or 16:9 shorts from the terminal.
Zero third-party Python dependencies; talks to the same FastAPI & MCP endpoints used by Peakclips Studio.

```bash
pip install -e ./cli

export PEAKCLIPS_API_URL=http://localhost:8000
peakclips process "https://youtube.com/watch?v=..." --wait
peakclips clips <job_id>
peakclips publish <job_id> 0 --platforms tiktok,youtube
```

For automated pipelines, pass `--webhook` and `--webhook-secret` and Peakclips signs the completion payload (`HMAC-SHA256`).

Use `--json` before the subcommand for machine-readable output:

```bash
peakclips --json process "https://youtube.com/watch?v=..." --wait > result.json
peakclips --json status <job_id> --watch > result.json
```

Source repository: [github.com/dihkard/Peakclips](https://github.com/dihkard/Peakclips).

