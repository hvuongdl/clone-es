# ⚡ Elasticsearch Clone Tool

CLI tool để clone indices & data từ cloud Elasticsearch về local.

## Setup

```bash
npm install
cp .env.example .env  # Sửa file .env với thông tin ES của bạn
```

## Sử dụng

### Clone tất cả indices theo prefix

```bash
# Clone full (mapping + settings + data)
node src/index.js -s https://cloud-es:9200 -k YOUR_API_KEY -p stage_

# Clone chỉ data (giữ mapping local)
node src/index.js -s https://cloud-es:9200 -k YOUR_API_KEY -p prod_ -m data-only

# Clone chỉ mapping (không data)
node src/index.js -s https://cloud-es:9200 -k YOUR_API_KEY -p stage_ -m mapping-only
```

### Clone 1 index cụ thể

```bash
node src/index.js -s https://cloud-es:9200 -k YOUR_API_KEY -i stage_products
```

### Xem danh sách indices

```bash
node src/index.js -s https://cloud-es:9200 -k YOUR_API_KEY -p stage_ --list
```

### Dùng .env file

```bash
# Sau khi config .env, chỉ cần:
node src/index.js -p stage_
```

## Options

| Flag           | Short | Description                           | Default                 |
| -------------- | ----- | ------------------------------------- | ----------------------- |
| `--source`     | `-s`  | Source ES URL (cloud)                 | `SOURCE_ES_URL` env     |
| `--api-key`    | `-k`  | API Key cho source ES                 | `SOURCE_ES_API_KEY` env |
| `--target`     | `-t`  | Target ES URL (local)                 | `http://localhost:9200` |
| `--prefix`     | `-p`  | Index prefix filter                   | —                       |
| `--index`      | `-i`  | Clone 1 index cụ thể                  | —                       |
| `--mode`       | `-m`  | `full` / `data-only` / `mapping-only` | `full`                  |
| `--batch-size` | `-b`  | Batch size cho bulk insert            | `1000`                  |
| `--yes`        | `-y`  | Bỏ qua confirm prompt                 | `false`                 |
| `--list`       |       | Chỉ list indices, không clone         | `false`                 |

## Clone Modes

| Mode           | Mapping | Settings | Data | Khi nào dùng                       |
| -------------- | ------- | -------- | ---- | ---------------------------------- |
| `full`         | ✅      | ✅       | ✅   | Setup lần đầu hoặc reset hoàn toàn |
| `data-only`    | ❌      | ❌       | ✅   | Refresh data, giữ mapping local    |
| `mapping-only` | ✅      | ✅       | ❌   | Chỉ cập nhật schema                |
