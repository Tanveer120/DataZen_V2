# DataZen Installation Guide

This guide provides step-by-step instructions to set up and run the DataZen project on a completely new system.

## 1. Prerequisites
Ensure you have the following installed on your system:
- **Node.js**: Version 18.x or higher.
- **npm**: Comes with Node.js.
- **Oracle Database**: Oracle Database XE (Express Edition) or a standard enterprise instance.
- **Git**: (Optional) For cloning the repository.

## 2. Setting Up Oracle Database Credentials
DataZen requires its own schema/user in your Oracle Database. You will need a DBA account (e.g., `SYS` or `SYSTEM`) to create this.

1. Connect to your Oracle database using SQL*Plus or a tool like SQL Developer:
   ```sql
   sqlplus sys as sysdba
   ```
2. Create the application user (schema) and grant the necessary privileges. Run the following commands:
   ```sql
   -- Create a new user named RPTAPP (you can change the password 'change_me' to a secure one)
   CREATE USER RPTAPP IDENTIFIED BY change_me DEFAULT TABLESPACE USERS TEMPORARY TABLESPACE TEMP;

   -- Grant necessary permissions
   GRANT CONNECT, RESOURCE, CREATE VIEW, CREATE SYNONYM TO RPTAPP;
   
   -- Grant quota on the default tablespace
   ALTER USER RPTAPP QUOTA UNLIMITED ON USERS;
   ```
3. Your database credentials are now:
   - **User:** `RPTAPP`
   - **Password:** `change_me` (or whatever you set)

## 3. Environment Configuration
The application requires environment variables to connect to your newly created database.

1. In the root directory of the project, copy the example environment file:
   ```bash
   cp .env.example .env
   ```
   *(On Windows, you can use `copy .env.example .env`)*

2. Open the `.env` file in a text editor and update the Oracle Database configuration section with your credentials:
   ```env
   ORACLE_HOST=localhost
   ORACLE_PORT=1521
   ORACLE_SERVICE=XEPDB1   # Update this to your database service name (e.g., ORCL or XEPDB1)
   ORACLE_USER=RPTAPP
   ORACLE_PASSWORD=change_me
   ```

3. Ensure you generate a secure random string for `JWT_SECRET` and `DOWNLOAD_TOKEN_SECRET` in the `.env` file.

## 4. Installing Dependencies
Install the required Node.js packages for all workspaces (API, Web, Shared):
```bash
npm install
```

## 5. Initializing the Database
DataZen uses an automated migration script to create the necessary tables, views, and seed data.

1. Run the database migration script to apply all mandatory schemas and seed data:
   ```bash
   npm run migrate
   ```
   *Note: This will execute the SQL scripts found in the `database/migrations` and `database/seeds` directories.*

2. Bootstrap the default System Administrator account:
   ```bash
   npm run bootstrap:admin
   ```
   *This creates a default user (`admin`) with the password (`Admin@12345678`) so you can log in to the web interface. You can override these using `ADMIN_USERNAME` and `ADMIN_PASSWORD` in your `.env`.*

## 6. Running the Application
Start the development server which spins up both the frontend and the backend API concurrently:
```bash
npm run dev
```

- The **Frontend (Web App)** will be available at: [http://localhost:5173](http://localhost:5173)
- The **Backend (API)** will run on: `http://localhost:8180`

You can now navigate to `http://localhost:5173` in your browser and log in with the administrator credentials created in step 5!
