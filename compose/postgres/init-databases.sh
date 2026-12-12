#!/bin/sh
# Crea una base de datos por BFF (lista separada por comas en POSTGRES_BFF_DATABASES).
set -eu

for db in $(echo "${POSTGRES_BFF_DATABASES:-}" | tr ',' ' '); do
  echo "Creando base de datos: ${db}"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<-SQL
    SELECT 'CREATE DATABASE "${db}"'
    WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = '${db}')\gexec
SQL
done
