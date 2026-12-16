# AtudTA Wet Market Platform

## Run locally

The Express backend serves this frontend and the API from the same local address. First make sure the project-root `.env` contains a valid `MONGO_URI` for your MongoDB database. Keep that file private.

In VS Code, open a terminal in the project root (the folder containing `server.js` and `package.json`) and run:

```powershell
npm start
```

When the terminal reports that MongoDB connected and the server is running, open `http://localhost:5000` in Chrome to see the public AtudTA homepage. Use its **Log in** link to sign in or **Get started** to create an account. Signup and login are sent to the backend; new accounts are saved in MongoDB, and passwords are stored as scrypt hashes rather than plain text. The VS Code launch configuration also expects the server to be running on port 5000.

Do not open the HTML files with `file://`; use `http://localhost:5000` so the frontend can reach the backend API. When the frontend is opened on `localhost` or `127.0.0.1`, API requests are sent to the local backend. Other hosts use the configured Render backend.

## Deploying on Render

The backend must be deployed as a Render **Web Service** with a valid `MONGO_URI` environment variable. If the frontend is deployed separately as a **Static Site**, open `app.js` and set `API_BASE_URL` to the backend Web Service URL, for example `https://your-backend.onrender.com` (no trailing slash), then redeploy the frontend. Leave it empty when the backend serves the frontend from the same origin.

The frontend must use the backend service URL, not its own Static Site URL. If login or signup still fails, open the backend service's Render logs and confirm it is running and connected to MongoDB.

## Pages

- `login.html` and `signup.html`: account access and registration
- `customer.html` and `products.html`: customer dashboard, catalog, and cart
- `payment.html`: checkout and payment details
- `reviews.html`: product details and customer reviews
- `vendor.html`: vendor inventory and incoming orders
- `rider.html` and `delivery.html`: rider dashboard and delivery queue
- `index.html`: public AtudTA homepage

All pages load shared behavior from `app.js` and shared styles from `styles.css`.

On the customer product page, use **Add to Cart** to keep shopping or **Buy Now** to go straight to checkout for that product. Buy Now does not change the existing cart. The cart shortcut is the compact 🛒 button with an item-count badge.

Vendors enter each product's stock quantity and choose whether it is measured in pieces or kilograms. Customers see the available stock in the catalog, and placing an order reduces the listed quantity.

Vendor registration requires a BIR Number along with the vendor's business role, badge number, stall number, and stall name. Vendors can view and update the BIR Number from their profile.

Products are stored in the MongoDB `products` collection. The product catalog is loaded from the backend API, and vendor product creation, availability changes, deletion, and customer stock reservations are saved there. After updating the app, sign out and sign in again so the browser receives a server session token. Use the same `MONGO_URI` database in MongoDB Compass; product data previously saved only in browser storage is not automatically copied to MongoDB.

The backend keeps API sessions in memory for 24 hours, so sign in again after restarting the server. Orders and order statuses are stored in MongoDB and shared across customer, vendor, and rider accounts; newly placed orders reserve product stock in the same backend flow. Each new order also creates a payment record in `payments` and a delivery record in `deliveries`; delivery status is updated when a rider accepts, starts, and completes a delivery. When a rider starts delivery, the backend records the pickup date and time and estimates delivery 30 minutes later. Riders must submit a JPG, PNG, or WEBP photo (up to 1 MB) when marking a delivery successful; the photo is saved with the order and shown in customer and rider delivery details. Assigned riders can replace delivery proof on completed orders. After delivery, customers can submit one 1-to-5-star rider rating per order with an optional comment; rider dashboards show their average rating and report count. Admin rider records show completed deliveries, ratings, and delivery reports, and flag riders with any delivery report or an average rating below 3/5 for admin review. These flags do not automatically suspend an account; an admin can suspend or restore the rider from the performance records or user management. If a rider marks a delivery unsuccessful because the customer is unavailable, the order is marked failed and return-to-seller instructions appear for the rider, customer, and vendor. Customers can attach one optional JPG, PNG, or WEBP photo (up to 1 MB) to a review of a product from their delivered order; it appears with that review, and customers can replace the photo after submitting the review. Customers can report an unsuccessful delivery while it is in progress, after it is marked unsuccessful, or after it is marked delivered; the report reason and assigned rider are saved with the order in MongoDB, and only one report is accepted per order. A customer's non-receipt report appears on the vendor and assigned rider dashboards, with an in-app alert on the next 15-second order refresh. For a delivered item, customers can submit one return request with a reason and required product photo; the vendor must approve it before the customer returns the item directly to the vendor. Customers can replace the photo while the vendor's approval is pending. Vendors can approve or decline requests on their dashboard, and receive an in-app alert when a new request arrives. Customer reviews are saved to and loaded from the `reviews` collection, and may only be submitted for products in that customer's delivered orders. Cart contents remain in browser storage. Older reviews, orders, and cart contents saved only in browser storage are not migrated automatically.

MongoDB collection names are lowercase and plural (`reviews`, `payments`, and `deliveries`). Make sure MongoDB Compass is connected to the same database named in `backend/.env`'s `MONGO_URI`; records created before this change are not backfilled into the new collections.