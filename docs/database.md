> **Legacy reference — not the approved target schema.** This document describes the earlier database and contains inaccuracies identified by the [database audit](database-audit.md). It is retained to help understand and preserve the existing application during reconstruction. Do not use it to create a new database or apply it as a migration. The proposed model is in [schema-design.md](../database/schema-design.md), with the conceptual relationships in [er-diagram.md](../database/er-diagram.md). Those documents are also drafts and are not ready-to-run migrations.

# Database Schema

All tables live in Supabase (PostgreSQL).
RLS is enabled on all tables.
All primary keys are UUID generated via `gen_random_uuid()`.

---

## `pump_stations`
Physical irrigation installation (πομόνα). One station serves multiple fields,
irrigating one field at a time. The legacy documentation assumed an ESP32 + Notecard at the station. This is a historical design assumption, not a statement about hardware currently purchased, installed or selected. The current working target is a primary Raspberry Pi controller per station; exact hardware and communication interfaces remain open. See [ADR-0003](decisions/0003-station-local-control.md).

| Column | Type | Nullable | Notes |
|---|---|---|---|
| `id` | uuid | ❌ | Primary key |
| `created_at` | timestamptz | ❌ | Auto set to now() |
| `name` | text | ❌ | e.g. "North Station" |
| `location_notes` | text | ✅ | e.g. "Near the road entrance" |
| `power_source` | text | ✅ | "grid", "generator", "solar" |
| `pump_model` | text | ✅ | Pump details |
| `reel_model` | text | ✅ | Καρούλι (hose reel) details |
| `active_field_id` | uuid | ✅ | FK → fields.id — which field is currently being irrigated |
| `notes` | text | ✅ | Any extra info |

### Foreign key behaviour
- `active_field_id` updated → **Cascade**
- `active_field_id` deleted → **Set NULL**

---

## `fields`
Stores field metadata. Links to its serving pump station.

| Column | Type | Nullable | Notes |
|---|---|---|---|
| `id` | uuid | ❌ | Primary key |
| `created_at` | timestamptz | ❌ | Auto set to now() |
| `name` | text | ❌ | Field name e.g. "North Cotton Field" |
| `station_id` | uuid | ✅ | Foreign key → pump_stations.id — which station serves this field |
| `image_url` | text | ✅ | Photo of the field |
| `crop_type` | text | ✅ | e.g. cotton, wheat |
| `seed_variety` | text | ✅ | Specific seed name or code |
| `irrigation_type` | text | ✅ | "water_gun" or "drip" |
| `area_stremma` | float4 | ✅ | Size in stremma (1 stremma = 1000m²) |
| `owner` | text | ✅ | Owner name |
| `rented` | bool | ❌ | Is the field rented? Defaults to false |
| `renter` | text | ✅ | Who rents it |
| `tax_declaration` | text | ✅ | Declaration reference |
| `agrotiko_code` | text | ✅ | Official Greek agricultural parcel code (ΑΓΡΟΤΙΚΟ) — for future TAXIS/AADE integration |
| `notes` | text | ✅ | Any extra info |

### Foreign key behaviour
- `station_id` updated → **Cascade**
- `station_id` deleted → **Set NULL**

---

## `sensor_readings`
One row per station every 5 minutes. Never edited, only appended to.

| Column | Type | Nullable | Notes |
|---|---|---|---|
| `id` | uuid | ❌ | Primary key |
| `field_id` | uuid | ✅ | Foreign key → fields.id — which field was being irrigated at time of reading |
| `station_id` | uuid | ✅ | Foreign key → pump_stations.id |
| `recorded_at` | timestamptz | ❌ | When ESP32 took the reading |
| `received_at` | timestamptz | ❌ | When Supabase received it, auto now() |
| `rain_detected` | bool | ❌ | Is it raining, defaults to false |
| `rain_mm` | float4 | ❌ | Rain volume since last reading |
| `wind_speed_kmh` | float4 | ❌ | Calculated from pulse count |
| `temperature_c` | float4 | ✅ | From BME280 |
| `humidity_pct` | float4 | ✅ | From BME280 |
| `pressure_hpa` | float4 | ✅ | From BME280 |
| `soil_moisture_pct` | float4 | ✅ | From capacitive sensor |
| `water_pressure_bar` | float4 | ✅ | From main pump sensor |
| `power_status` | bool | ❌ | Is the grid up, defaults to true |

### Foreign key behaviour
- `field_id` updated → **Cascade**
- `field_id` deleted → **Set NULL** (preserve historical data)
- `station_id` updated → **Cascade**
- `station_id` deleted → **Set NULL**

---

## `device_status`
One row per pump station, updated in real time. Never accumulates rows.

| Column | Type | Nullable | Notes |
|---|---|---|---|
| `id` | uuid | ❌ | Primary key |
| `field_id` | uuid | ✅ | Foreign key → fields.id — currently irrigating this field |
| `station_id` | uuid | ✅ | Foreign key → pump_stations.id |
| `updated_at` | timestamptz | ❌ | Last contact from device, auto now() |
| `relay_state` | bool | ❌ | Irrigation on or off, defaults to false |
| `online` | bool | ❌ | Is device reachable, defaults to false |
| `firmware_version` | text | ✅ | Useful for tracking updates |

### Foreign key behaviour
- `field_id` updated → **Cascade**
- `field_id` deleted → **Set NULL**
- `station_id` updated → **Cascade**
- `station_id` deleted → **Set NULL**

---

## `profiles`
One row per user. Extends Supabase Auth with display name and avatar.

| Column | Type | Nullable | Notes |
|---|---|---|---|
| `id` | uuid | ❌ | Primary key |
| `user_id` | uuid | ❌ | Foreign key → auth.users.id |
| `full_name` | text | ✅ | Display name |
| `avatar_url` | text | ✅ | Supabase storage URL |
| `created_at` | timestamptz | ❌ | Auto set to now() |
| `updated_at` | timestamptz | ❌ | Auto set to now() |

### Foreign key behaviour
- `user_id` updated → **Cascade**
- `user_id` deleted → **Cascade**

---

## `snapshots`
Camera images from the field. Empty until camera hardware is installed.

| Column | Type | Nullable | Notes |
|---|---|---|---|
| `id` | uuid | ❌ | Primary key |
| `field_id` | uuid | ✅ | Foreign key → fields.id |
| `taken_at` | timestamptz | ❌ | When the photo was taken |
| `trigger` | text | ❌ | "scheduled", "on_demand", or "alert" |
| `image_url` | text | ✅ | Supabase storage URL |

### Foreign key behaviour
- `field_id` updated → **Cascade**
- `field_id` deleted → **Set NULL**

---

## `irrigation_events`
Auto-logged every time irrigation starts or stops via relay.

| Column | Type | Nullable | Notes |
|---|---|---|---|
| `id` | uuid | ❌ | Primary key |
| `field_id` | uuid | ✅ | Foreign key → fields.id |
| `station_id` | uuid | ✅ | Foreign key → pump_stations.id |
| `started_at` | timestamptz | ❌ | When relay turned on |
| `ended_at` | timestamptz | ✅ | When relay turned off, null if still active |
| `duration_minutes` | float4 | ✅ | Calculated when session ends |
| `trigger` | text | ❌ | "manual", "scheduled", "auto" |
| `notes` | text | ✅ | Any extra info |

### Foreign key behaviour
- `field_id` updated → **Cascade**
- `field_id` deleted → **Set NULL**
- `station_id` updated → **Cascade**
- `station_id` deleted → **Set NULL**

---

## `irrigation_schedules`
Planned future irrigations — triggers relay automatically.

| Column | Type | Nullable | Notes |
|---|---|---|---|
| `id` | uuid | ❌ | Primary key |
| `field_id` | uuid | ✅ | Foreign key → fields.id |
| `station_id` | uuid | ✅ | Foreign key → pump_stations.id |
| `scheduled_at` | timestamptz | ❌ | When to start |
| `duration_minutes` | int4 | ❌ | How long to run |
| `repeat` | text | ✅ | "none", "daily", "weekly" |
| `active` | bool | ❌ | Is schedule enabled, defaults to true |
| `notes` | text | ✅ | Any extra info |

### Foreign key behaviour
- `field_id` updated → **Cascade**
- `field_id` deleted → **Set NULL**
- `station_id` updated → **Cascade**
- `station_id` deleted → **Set NULL**

---

## `fertilization_log`
Manual entry for every fertilization event. Captures both agronomic and financial data.

| Column | Type | Nullable | Notes |
|---|---|---|---|
| `id` | uuid | ❌ | Primary key |
| `field_id` | uuid | ✅ | Foreign key → fields.id |
| `applied_at` | timestamptz | ❌ | When fertilizer was applied |
| `product_name` | text | ❌ | Brand or product name |
| `product_type` | text | ✅ | "nitrogen", "phosphorus", "foliar", "organic" etc. |
| `quantity` | float4 | ❌ | Amount applied |
| `unit` | text | ❌ | "kg", "lt", "bags" |
| `application_method` | text | ✅ | "spreader", "sprayer", "manual" |
| `applied_by` | text | ✅ | Who applied it |
| `cost` | float4 | ✅ | Total cost in € |
| `invoice_ref` | text | ✅ | Invoice number or MARK reference |
| `notes` | text | ✅ | Any extra info |

### Foreign key behaviour
- `field_id` updated → **Cascade**
- `field_id` deleted → **Set NULL**

---

## Relationships

| Parent | Relationship | Child |
|---|---|---|
| pump_stations | one to many | fields |
| pump_stations | one to many | sensor_readings |
| pump_stations | one to many | device_status |
| pump_stations | one to many | irrigation_events |
| pump_stations | one to many | irrigation_schedules |
| fields | one to many | sensor_readings |
| fields | one to one | device_status |
| fields | one to many | snapshots |
| fields | one to many | irrigation_events |
| fields | one to many | irrigation_schedules |
| fields | one to many | fertilization_log |
| auth.users | one to one | profiles |
| auth.users | one to one | user_preferences |

**Special:** `pump_stations.active_field_id` → `fields.id` (tracks current irrigation target)

---

## Key concepts

- **Pump station (πομόνα)** — the physical hub for the pump, power supply, hose reel (καρούλι) and water gun. The ESP32/Notecard wording in this legacy guide is historical only; it is not the selected or installed hardware.
- **active_field_id** — set when irrigation starts, cleared to null when it stops. Tracks where the hose reel is currently pointed.
- **Legacy sensor readings were station-oriented** — the old schema associates readings with a station and optionally the field being irrigated. The target model instead gives sensors and devices explicit identities; see the proposed schema.
- **One field at a time** — a station can only irrigate one field at a time. Equipment is moved manually between fields.

---

## Notes
- Sensor readings are append-only — never edit or delete historical data
- device_status has exactly one row per pump station, updated in place
- snapshots table is future-proofed, not yet in use
- All timestamps are timestamptz (timezone aware)
- Greek land unit: stremma (1 stremma = 1000m², ~0.1 hectares)

For current architectural direction, see [ADR-0003 — station-local control](decisions/0003-station-local-control.md).