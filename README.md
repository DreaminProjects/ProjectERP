# ProjectERP

A Nepal-focused, multi-tenant ERP platform for furniture, hardware, and related businesses.

## Architecture

- React and Vite web application
- NestJS and TypeScript API gateway and domain services
- PostgreSQL databases owned by individual services
- Docker Compose for local development

The current implementation uses tenant-scoped records in each service database. See [platform/README.md](./platform/README.md) for service boundaries, setup, security notes, and current feature limitations.

## Development

Start from the `platform` directory and follow the setup instructions in [platform/README.md](./platform/README.md). Do not use production or customer data with the current local Compose setup; the project documents controls that are not yet production-ready.