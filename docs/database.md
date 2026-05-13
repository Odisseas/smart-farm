# Database Schema

All tables live in Supabase (PostgreSQL).
RLS is enabled on all tables.
All primary keys are UUID generated via `gen_random_uuid()`.

---

## `fields`
Stores field metadata. Parent table — all other tables reference this.

| Column | Type | Nullable | Notes |
|---|---|---|---|
| `id` | uuid | ❌ | Primary key |
| `created_at` | timestamptz | ❌ | Auto set to now() |
| `name` | text | ❌ | Field name e.g. "North Cotton Field" |
| `image_url` | text | ✅ | Photo of the field |
| `crop_type` | text | ✅ | e.g. cotton, wheat |
| `seed_variety` | text | ✅ | Specific seed name or code |
| `irrigation_type` | text | ✅ | "water_gun" or "drip" |
| `area_stremma` | float4 | ✅ | Size in stremma (1 stremma = 1000m²) |
| `owner` | text | ✅ | Owner name |
| `rented` | bool | ❌ | Is the field rented? Defaults to false |
| `renter` | text | ✅ | Who rents it |
| `tax_declaration` | text | ✅ | Declaration reference |
| `notes` | text | ✅ | Any extra info |

---

## `sensor_readings`
One row per field every 5 minutes. Never edited, only appended to.

| Column | Type | Nullable | Notes |
|---|---|---|---|
| `id` | uuid | ❌ | Primary key |
| `field_id` | uuid | ✅ | Foreign key → fields.id |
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

---

## `device_status`
One row per field device, updated in real time. Never accumulates rows.

| Column | Type | Nullable | Notes |
|---|---|---|---|
| `id` | uuid | ❌ | Primary key |
| `field_id` | uuid | ✅ | Foreign key → fields.id |
| `updated_at` | timestamptz | ❌ | Last contact from device, auto now() |
| `relay_state` | bool | ❌ | Irrigation on or off, defaults to false |
| `online` | bool | ❌ | Is device reachable, defaults to false |
| `firmware_version` | text | ✅ | Useful for tracking updates |

### Foreign key behaviour
- `field_id` updated → **Cascade**
- `field_id` deleted → **Set NULL**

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
| `started_at` | timestamptz | ❌ | When relay turned on |
| `ended_at` | timestamptz | ✅ | When relay turned off, null if still active |
| `duration_minutes` | float4 | ✅ | Calculated when session ends |
| `trigger` | text | ❌ | "manual", "scheduled", "auto" |
| `notes` | text | ✅ | Any extra info |

---

## `irrigation_schedules`
Planned future irrigations — triggers relay automatically.

| Column | Type | Nullable | Notes |
|---|---|---|---|
| `id` | uuid | ❌ | Primary key |
| `field_id` | uuid | ✅ | Foreign key → fields.id |
| `scheduled_at` | timestamptz | ❌ | When to start |
| `duration_minutes` | int4 | ❌ | How long to run |
| `repeat` | text | ✅ | "none", "daily", "weekly" |
| `active` | bool | ❌ | Is schedule enabled, defaults to true |
| `notes` | text | ✅ | Any extra info |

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

## Relationships

fields (1) ──── (many) sensor_readings
fields (1) ──── (1) device_status
fields (1) ──── (many) snapshots
fields (1) ──── (many) irrigation_events
fields (1) ──── (1+) irrigation_schedules
fields (1) ──── (many) fertilization_log
---

## Notes
- Sensor readings are append-only — never edit or delete historical data
- device_status has exactly one row per field, updated in place
- snapshots table is future-proofed, not yet in use
- All timestamps are timestamptz (timezone aware)
- Greek land unit: stremma (1 stremma = 1000m², ~0.1 hectares)