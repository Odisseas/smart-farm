# Smart Farm

IoT monitoring and control system for field irrigation and Maintenance.

## Hardware
- ESP32 (Adafruit HUZZAH32 Feather)
- Blues Notecard EMEA
- Sensors: rain, wind, atmospheric, soil moisture, water pressure
- Mains relay for irrigation control

## Stack
- **App**: Expo (React Native + Web)
- **Database**: Supabase (Postgres)
- **Connectivity**: Blues Notehub → Supabase webhook
- **Notifications**: Expo Push Notifications

## Project Structure
- `/app` — Expo application
- `/firmware` — ESP32 Arduino code
- `/docs` — Architecture notes and wiring diagrams

## Setup
_Instructions will be added as we build each layer._