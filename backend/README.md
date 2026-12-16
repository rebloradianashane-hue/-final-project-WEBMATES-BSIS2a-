# Backend

The backend is an Express API backed by MongoDB and serves the frontend from the `frontend/` directory.

## Requirements

- Node.js and npm
- A reachable MongoDB database

## Configuration

Create `backend/.env` and set the MongoDB connection string. `PORT` is optional and defaults to `5000`.

```env
MONGO_URI=<your MongoDB connection string>
PORT=5000
```

Keep `.env` private; do not commit database credentials.

## Install and run

The project has one `package.json` at the repository root. From that directory, run:

```powershell
npm install
npm start
```

For development with automatic restarts:

```powershell
npm run dev
```

The server starts listening only after it connects to MongoDB. When startup succeeds, open `http://localhost:5000` (or the configured port) to load the public `index.html` homepage.

## Docker Compose

Docker Compose is not configured in this repository yet; it has no `compose.yaml` or backend `Dockerfile`. Therefore, `docker compose up` will not start the app until those files are added. For now, use the local install and run commands above.

## API routes

- `/api/register` — account registration
- `/api/auth` — login and account profile
- `/api/admin` — admin dashboard, user management, and rider/order/product/delivery records
- `/api/vendor` — fresh produce agreement acceptance and monthly paid sales
- `/api/users` — user accounts
- `/api/products` — products
- `/api/reviews` — product reviews
- `/api/orders` — orders
- `/api/deliveries` — delivery records
- `/api/payments` — payment records

Protected routes require a valid session token.

Vendors must accept the honesty and fresh produce agreement before listing or selling products. The monthly sales report includes delivered, recorded-paid product orders and excludes delivery fees. AtudTA does not deduct a platform fee.

After an order is delivered, its customer can submit one 1-to-5-star rating per store represented in that order and one optional rider rating. Store and rider ratings, with optional comments, are saved with the order and can only be submitted by that order's customer.

Admin accounts are stored in the `atudta_admins` collection; customer, vendor, and rider accounts remain in `users`. Each Admin has the system role `Admin`, an editable position title (such as Backend Developer), and a separate `adminLevel` that controls permissions. On an existing database, run `node backend/scripts/migrate-admins.js` once to move legacy Admin records safely. The migration keeps source records until all copies are verified; if the same name, email, and contact already exist in `atudta_admins`, that existing Admin account and password are retained.

## Delete behavior

Account, product, and review delete actions permanently remove their matching MongoDB documents. Delivery and payment delete routes also remove their matching documents. Records that were soft-deleted before this behavior was added are not automatically purged.
