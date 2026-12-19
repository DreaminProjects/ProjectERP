\getenv auth_migrator_password AUTH_MIGRATOR_DB_PASSWORD
\getenv auth_service_password AUTH_SERVICE_DB_PASSWORD
\getenv catalog_migrator_password CATALOG_MIGRATOR_DB_PASSWORD
\getenv catalog_service_password CATALOG_SERVICE_DB_PASSWORD
\getenv inventory_migrator_password INVENTORY_MIGRATOR_DB_PASSWORD
\getenv inventory_service_password INVENTORY_SERVICE_DB_PASSWORD
\getenv sales_migrator_password SALES_MIGRATOR_DB_PASSWORD
\getenv sales_service_password SALES_SERVICE_DB_PASSWORD

CREATE ROLE auth_migrator LOGIN PASSWORD :'auth_migrator_password';
CREATE ROLE auth_service LOGIN PASSWORD :'auth_service_password';
CREATE ROLE catalog_migrator LOGIN PASSWORD :'catalog_migrator_password';
CREATE ROLE catalog_service LOGIN PASSWORD :'catalog_service_password';
CREATE ROLE inventory_migrator LOGIN PASSWORD :'inventory_migrator_password';
CREATE ROLE inventory_service LOGIN PASSWORD :'inventory_service_password';
CREATE ROLE sales_migrator LOGIN PASSWORD :'sales_migrator_password';
CREATE ROLE sales_service LOGIN PASSWORD :'sales_service_password';

CREATE DATABASE auth OWNER auth_migrator;
CREATE DATABASE catalog OWNER catalog_migrator;
CREATE DATABASE inventory OWNER inventory_migrator;
CREATE DATABASE sales OWNER sales_migrator;

\connect auth
GRANT CONNECT ON DATABASE auth TO auth_service;
GRANT USAGE ON SCHEMA public TO auth_service;
ALTER DEFAULT PRIVILEGES FOR ROLE auth_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO auth_service;
ALTER DEFAULT PRIVILEGES FOR ROLE auth_migrator IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO auth_service;

\connect catalog
GRANT CONNECT ON DATABASE catalog TO catalog_service;
GRANT USAGE ON SCHEMA public TO catalog_service;
ALTER DEFAULT PRIVILEGES FOR ROLE catalog_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO catalog_service;
ALTER DEFAULT PRIVILEGES FOR ROLE catalog_migrator IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO catalog_service;

\connect inventory
GRANT CONNECT ON DATABASE inventory TO inventory_service;
GRANT USAGE ON SCHEMA public TO inventory_service;
ALTER DEFAULT PRIVILEGES FOR ROLE inventory_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO inventory_service;
ALTER DEFAULT PRIVILEGES FOR ROLE inventory_migrator IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO inventory_service;

\connect sales
GRANT CONNECT ON DATABASE sales TO sales_service;
GRANT USAGE ON SCHEMA public TO sales_service;
ALTER DEFAULT PRIVILEGES FOR ROLE sales_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO sales_service;
ALTER DEFAULT PRIVILEGES FOR ROLE sales_migrator IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO sales_service;
