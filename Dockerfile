FROM python:3.12-slim

WORKDIR /app
RUN mkdir -m 0700 /run/wattson-credentials

# Dependencies first for better layer caching.
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY *.py ./

# Dashboard CSS/JS; report.py reads them at generation time.
COPY static ./static

# Wattson Studio; report.py publishes it beside the Classic page.
COPY studio ./studio

# The poller runs in burst mode and exits when the burst ends;
# compose restarts it (restart: unless-stopped), so it runs forever.
CMD ["python", "poller.py", "--burst", "--minutes", "720"]
