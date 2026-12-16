         // ==========================================
        // DATA MODEL / ERD IN-MEMORY & LOCALSTORAGE
        // ==========================================
        
        const localFrontendHosts = ["localhost", "127.0.0.1"];
        const API_BASE_URL = window.location.protocol === "file:" || localFrontendHosts.includes(window.location.hostname)
            ? "http://localhost:5000"
            : "https://final-project-webmates-bsis2a-l8zw.onrender.com";
        const initialProducts = [];
        const removedProductIds = new Set(["P1", "P2", "P3", "P4"]);

        // System State
        let users = JSON.parse(localStorage.getItem("atudtaUsers") || "[]");
        users.forEach(user => { delete user.password; });
        localStorage.setItem("atudtaUsers", JSON.stringify(users));
        let products = JSON.parse(localStorage.getItem("atudtaProducts") || JSON.stringify(initialProducts))
            .filter(product => !removedProductIds.has(product.id));
        let orders = [];
        let reviews = [];
        let cart = [];
        localStorage.setItem("atudtaProducts", JSON.stringify(products));
        const DELIVERY_FEE = 58;
        let selectedCartProductIds = new Set();
        
        let currentUser = null;
        let currentVendorAgreementVersion = null;
        let vendorAgreementAccepted = false;
        let selectedCategory = "All";
        let isRiderDuty = true;
        let riderCurrentLocation = null;
        let riderLocationRequestPending = false;
        const riderDeliveryProofFiles = new Map();
        const customerReturnProofFiles = new Map();
        let selectedReviewImageData = "";
        let selectedProductId = null;

        function getCartStorageKey(userId) {
            return `atudtaCart:${encodeURIComponent(userId)}`;
        }

        function loadCartForUser(user) {
            if (!user?.id) {
                return [];
            }
            const savedCart = JSON.parse(localStorage.getItem(getCartStorageKey(user.id)) || "[]");
            return Array.isArray(savedCart)
                ? savedCart.filter(item => !removedProductIds.has(item.productId))
                : [];
        }

        function saveCartForCurrentUser() {
            if (!currentUser?.id) {
                throw new Error("Cannot save cart without a signed-in user.");
            }
            localStorage.setItem(getCartStorageKey(currentUser.id), JSON.stringify(cart));
        }

        function getProductStock(product) {
            const stock = Number(product.stock);
            return Number.isFinite(stock) && stock >= 0 ? stock : null;
        }

        function formatQuantity(quantity) {
            return Number(quantity).toLocaleString(undefined, { maximumFractionDigits: 2 });
        }

        function getStockUnitLabel(stockUnit) {
            return stockUnit === "kg" ? "kg" : "pcs";
        }

        function getCartQuantityStep(product) {
            return product?.stockUnit === "kg" ? 0.1 : 1;
        }

        async function apiRequest(path, options = {}) {
            const headers = { ...(options.headers || {}) };
            if (options.body !== undefined) {
                headers["Content-Type"] = "application/json";
            }
            const token = sessionStorage.getItem("atudtaAuthToken");
            if (token) {
                headers.Authorization = `Bearer ${token}`;
            }

            let response;
            try {
                response = await fetch(`${API_BASE_URL}${path}`, { ...options, headers });
            } catch (error) {
                if (error instanceof TypeError) {
                    throw new Error("Could not reach the API server. Check the backend URL and CORS settings.");
                }
                throw error;
            }

            const responseText = await response.text();
            let result;
            try {
                result = JSON.parse(responseText);
            } catch (error) {
                throw new Error(
                    `The API returned a non-JSON response (HTTP ${response.status}). ` +
                    "Check that the backend URL points to your Render web service."
                );
            }
            if (!response.ok) {
                throw new Error(result?.error || result?.message || "The request could not be completed.");
            }
            return result;
        }

        async function loadProductsFromDatabase() {
            const loadedProducts = await apiRequest("/api/products");
            if (!Array.isArray(loadedProducts)) {
                throw new Error("The server returned an invalid product list.");
            }
            products = loadedProducts.filter(product => !removedProductIds.has(product.id));
            localStorage.setItem("atudtaProducts", JSON.stringify(products));
        }

        async function loadOrdersFromDatabase() {
            const loadedOrders = await apiRequest("/api/orders");
            if (!Array.isArray(loadedOrders)) {
                throw new Error("The server returned an invalid order list.");
            }
            orders = loadedOrders;
        }

        async function loadReviewsFromDatabase() {
            const loadedReviews = await apiRequest("/api/reviews");
            if (!Array.isArray(loadedReviews)) {
                throw new Error("The server returned an invalid review list.");
            }
            reviews = loadedReviews;
        }

        function renderAdminUserRows(accounts, emptyMessage) {
            return accounts.length
                ? accounts.map(user => {
                    const suspended = Boolean(user.deletedAt);
                    const accountType = user.accountType === "admin" ? "admin" : "user";
                    const creatorId = String(user.createdBy?._id || user.createdBy || "");
                    const canManage = user.role !== "Admin" || (
                        currentUser.adminLevel === "super_admin" &&
                        user.adminLevel === "sub_admin" &&
                        creatorId === currentUser.id
                    );
                    const action = canManage
                        ? `<button type="button" onclick="setAdminUserSuspended('${escapeHTML(user.id)}', ${!suspended}, '${accountType}')"
                            class="rounded-lg px-3 py-1.5 text-xs font-bold ${suspended ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}">
                            ${suspended ? "Restore" : "Suspend"}
                        </button>`
                        : "—";
                    const roleLabel = user.role === "Admin"
                        ? `${user.adminTitle || "Admin"} (${user.adminLevel === "super_admin" ? "Super Admin" : "Admin User"})`
                        : user.role;
                    return `<tr>
                        <td class="px-4 py-3 font-semibold text-slate-800">${escapeHTML(user.name)}</td>
                        <td class="px-4 py-3 text-slate-600">${escapeHTML(user.email)}</td>
                        <td class="px-4 py-3 text-slate-600">${escapeHTML(roleLabel)}</td>
                        <td class="px-4 py-3"><span class="rounded-full px-2 py-1 text-xs font-bold ${suspended ? "bg-rose-100 text-rose-700" : "bg-emerald-100 text-emerald-700"}">${suspended ? "Suspended" : "Active"}</span></td>
                        <td class="px-4 py-3 text-right">${action}</td>
                    </tr>`;
                }).join("")
                : `<tr><td colspan="5" class="px-4 py-8 text-center text-slate-500">${escapeHTML(emptyMessage)}</td></tr>`;
        }

        async function loadAdminDashboard() {
            const usersTable = document.getElementById("adminUsersTableBody");
            const adminAccountsTable = document.getElementById("adminAccountsTableBody");
            const adminManagementSection = document.getElementById("adminManagementSection");
            const loadingRow = '<tr><td colspan="5" class="px-4 py-8 text-center text-slate-500">Loading accounts...</td></tr>';
            if (usersTable) {
                usersTable.innerHTML = loadingRow;
            }
            if (adminAccountsTable) {
                adminAccountsTable.innerHTML = loadingRow;
            }

            try {
                const [dashboard, accountRecords] = await Promise.all([
                    apiRequest("/api/admin/dashboard"),
                    apiRequest("/api/admin/users")
                ]);
                if (!Array.isArray(accountRecords)) {
                    throw new Error("The server returned an invalid account list.");
                }

                const isSuperAdmin = dashboard.currentAdminLevel === "super_admin";
                const createAdminFormToggle = document.getElementById("createAdminFormToggle");
                if (adminManagementSection) {
                    adminManagementSection.classList.toggle("hidden", !isSuperAdmin);
                }
                if (!isSuperAdmin) {
                    toggleAdminManagementModal(false);
                }
                if (createAdminFormToggle) {
                    if (!isSuperAdmin) {
                        toggleCreateAdminModal(false);
                    }
                    createAdminFormToggle.classList.toggle("hidden", !isSuperAdmin);
                }
                document.getElementById("adminCustomers").textContent = dashboard.users.customers;
                document.getElementById("adminVendors").textContent = dashboard.users.vendors;
                document.getElementById("adminRiders").textContent = dashboard.users.riders;
                document.getElementById("adminProducts").textContent = dashboard.products;
                document.getElementById("adminOrders").textContent = dashboard.orders;
                document.getElementById("adminDeliveries").textContent = dashboard.deliveries;

                const regularUsers = accountRecords.filter(user => user.role !== "Admin");
                const adminAccounts = accountRecords.filter(user => user.role === "Admin");
                if (usersTable) {
                    usersTable.innerHTML = renderAdminUserRows(regularUsers, "No customer, vendor, or rider accounts found.");
                }
                if (adminAccountsTable) {
                    adminAccountsTable.innerHTML = renderAdminUserRows(adminAccounts, "No Admin accounts found.");
                }
            } catch (error) {
                console.error("Could not load admin data from MongoDB.", error);
                const errorRow = `<tr><td colspan="5" class="px-4 py-8 text-center text-rose-600">${escapeHTML(error.message || "Could not load accounts.")}</td></tr>`;
                if (usersTable) {
                    usersTable.innerHTML = errorRow;
                }
                if (adminAccountsTable) {
                    adminAccountsTable.innerHTML = errorRow;
                }
                showToast(error.message || "Could not load admin data.", "error");
            }
        }

        function toggleAdminManagementModal(open) {
            const modal = document.getElementById("adminManagementModal");
            const toggleButton = document.getElementById("adminManagementToggle");
            if (!modal) {
                return;
            }

            modal.classList.toggle("hidden", !open);
            modal.classList.toggle("flex", open);
            if (toggleButton) {
                toggleButton.setAttribute("aria-expanded", String(open));
            }
            if (open) {
                modal.querySelector('button[aria-label="Close Admin Management"]').focus();
            } else if (toggleButton && !toggleButton.closest("section").classList.contains("hidden")) {
                toggleButton.focus();
            }
        }

        function toggleCreateAdminModal(open) {
            const modal = document.getElementById("createAdminModal");
            const toggleButton = document.getElementById("createAdminFormToggle");
            if (!modal) {
                return;
            }

            modal.classList.toggle("hidden", !open);
            modal.classList.toggle("flex", open);
            if (toggleButton) {
                toggleButton.setAttribute("aria-expanded", String(open));
                toggleButton.textContent = "Add another admin";
            }
            if (open) {
                document.getElementById("adminName").focus();
            } else if (toggleButton && !toggleButton.classList.contains("hidden")) {
                toggleButton.focus();
            }
        }

        async function createAdminUser(event) {
            event.preventDefault();
            const form = event.currentTarget;
            const submitButton = form.querySelector('button[type="submit"]');
            const account = {
                name: capitalizeFirstLetter(document.getElementById("adminName").value.trim()),
                email: document.getElementById("adminEmail").value.trim(),
                adminTitle: document.getElementById("adminTitle").value.trim(),
                password: document.getElementById("adminPassword").value,
                contactNumber: document.getElementById("adminContact").value.trim(),
                address: document.getElementById("adminAddress").value.trim()
            };

            submitButton.disabled = true;
            try {
                const result = await apiRequest("/api/admin/users", {
                    method: "POST",
                    body: JSON.stringify(account)
                });
                form.reset();
                toggleCreateAdminModal(false);
                showToast(result.message || "Admin account created.");
                await loadAdminDashboard();
            } catch (error) {
                console.error("Could not create Admin account.", error);
                showToast(error.message || "Could not create the Admin account.", "error");
            } finally {
                submitButton.disabled = false;
            }
        }

        const adminRecordColumns = {
            riders: [
                { label: "Name", value: rider => rider.name },
                { label: "Email", value: rider => rider.email },
                { label: "Contact", value: rider => rider.contactNumber },
                { label: "License", value: rider => rider.licenseNumber || "—" },
                { label: "Completed deliveries", value: rider => rider.completedDeliveries },
                { label: "Average rating", value: rider => rider.averageRating === null ? "Not rated" : `${rider.averageRating.toFixed(1)} / 5 (${rider.ratingCount})` },
                { label: "Delivery reports", value: rider => rider.reportCount },
                {
                    label: "Latest report details",
                    value: rider => (rider.reportDetails || [])
                        .map(report => `Order ${report.orderNumber} (${new Date(report.reportedAt).toLocaleDateString()}): ${report.reason}`)
                        .join(" | ") || "—"
                },
                { label: "Performance", value: rider => rider.performanceNeedsReview ? "Needs review" : "No concerns" },
                { label: "Status", value: rider => rider.deletedAt ? "Suspended" : "Active" },
                {
                    label: "Action",
                    render: rider => `<button type="button" onclick="setAdminUserSuspended('${escapeHTML(rider._id)}', ${!rider.deletedAt}, 'user')"
                        class="rounded-lg px-3 py-1.5 text-xs font-bold ${rider.deletedAt ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}">
                        ${rider.deletedAt ? "Restore" : "Suspend"}
                    </button>`
                }
            ],
            customers: [
                { label: "Name", value: customer => customer.name },
                { label: "Email", value: customer => customer.email },
                { label: "Contact", value: customer => customer.contactNumber },
                { label: "Status", value: customer => customer.deletedAt ? "Suspended" : "Active" }
            ],
            vendors: [
                { label: "Name", value: vendor => vendor.name },
                { label: "Email", value: vendor => vendor.email },
                { label: "Contact", value: vendor => vendor.contactNumber },
                { label: "Stall", value: vendor => vendor.stallName || "—" },
                { label: "Business role", value: vendor => vendor.businessRole || "—" },
                { label: "Fresh produce agreement", value: vendor => vendor.earnings?.agreementAccepted ? "Accepted" : "Pending" },
                { label: "Sales period", value: vendor => vendor.earnings?.period || "—" },
                { label: "Monthly sales", value: vendor => `₱${Number(vendor.earnings?.eligibleProductSubtotal || 0).toFixed(2)}` },
                { label: "Paid orders", value: vendor => vendor.earnings?.eligibleOrderCount || 0 },
                { label: "Status", value: vendor => vendor.deletedAt ? "Suspended" : "Active" }
            ],
            products: [
                { label: "Product", value: product => product.productName },
                { label: "Vendor", value: product => product.vendorID?.name || "—" },
                { label: "Category", value: product => product.category },
                { label: "Price", value: product => `₱${Number(product.price).toFixed(2)}` },
                { label: "Stock", value: product => `${product.stock} ${product.stockUnit}` },
                { label: "Status", value: product => product.deletedAt ? "Deleted" : product.inStock ? "In stock" : "Out of stock" }
            ],
            orders: [
                { label: "Order #", value: order => order.orderNumber },
                { label: "Customer", value: order => order.customerName },
                { label: "Items", value: order => (order.items || []).map(item => `${item.productName} × ${item.quantity} ${item.stockUnit}`).join(", ") },
                { label: "Total", value: order => `₱${Number(order.totalAmount).toFixed(2)}` },
                { label: "Payment", value: order => `${order.paymentMethod} (${order.paymentStatus})` },
                { label: "Status", value: order => order.orderStatus }
            ],
            deliveries: [
                { label: "Order #", value: delivery => delivery.orderID?.orderNumber || "—" },
                { label: "Rider", value: delivery => delivery.courierID?.name || delivery.courierName || "Unassigned" },
                { label: "Status", value: delivery => delivery.deliveryStatus },
                { label: "Estimated", value: delivery => delivery.estimatedDeliveryDate ? new Date(delivery.estimatedDeliveryDate).toLocaleString() : "—" },
                { label: "Picked up", value: delivery => delivery.pickupAt ? new Date(delivery.pickupAt).toLocaleString() : "—" },
                { label: "Delivered", value: delivery => delivery.deliveredAt ? new Date(delivery.deliveredAt).toLocaleString() : "—" }
            ]
        };
        const adminRecordTitles = {
            riders: "Rider Accounts",
            customers: "Customer Accounts",
            vendors: "Vendor Accounts",
            products: "Product Inventory",
            orders: "Orders",
            deliveries: "Delivery Records"
        };

        async function showAdminRecords(type) {
            const columns = adminRecordColumns[type];
            if (!columns) {
                return;
            }

            const modal = document.getElementById("adminRecordsModal");
            const title = document.getElementById("adminRecordsTitle");
            const content = document.getElementById("adminRecordsContent");
            title.textContent = adminRecordTitles[type];
            content.innerHTML = '<p class="py-8 text-center text-slate-500">Loading records...</p>';
            modal.classList.remove("hidden");
            modal.classList.add("flex");

            try {
                const records = await apiRequest(`/api/admin/records/${type}`);
                if (!Array.isArray(records)) {
                    throw new Error("The server returned an invalid records list.");
                }
                content.innerHTML = records.length
                    ? `<div class="overflow-x-auto"><table class="w-full min-w-max text-left text-sm">
                        <thead class="bg-slate-50 text-xs font-bold uppercase text-slate-600"><tr>
                            ${columns.map(column => `<th class="px-4 py-3">${escapeHTML(column.label)}</th>`).join("")}
                        </tr></thead>
                        <tbody class="divide-y divide-slate-100">
                            ${records.map(record => `<tr>${columns.map(column => `<td class="max-w-sm px-4 py-3 text-slate-700">${column.render ? column.render(record) : escapeHTML(column.value(record))}</td>`).join("")}</tr>`).join("")}
                        </tbody>
                    </table></div>`
                    : '<p class="py-8 text-center text-slate-500">No records found.</p>';
            } catch (error) {
                console.error(`Could not load admin ${type}.`, error);
                content.innerHTML = `<p class="py-8 text-center text-rose-600">${escapeHTML(error.message || `Could not load ${type}.`)}</p>`;
            }
        }

        function closeAdminRecords() {
            const modal = document.getElementById("adminRecordsModal");
            modal.classList.add("hidden");
            modal.classList.remove("flex");
        }

        async function setAdminUserSuspended(userId, suspended, accountType) {
            try {
                await apiRequest(`/api/admin/users/${encodeURIComponent(userId)}/status`, {
                    method: "PATCH",
                    body: JSON.stringify({ suspended, accountType })
                });
                showToast(suspended ? "Account suspended." : "Account restored.");
                await loadAdminDashboard();
                if (document.getElementById("adminRecordsTitle")?.textContent === adminRecordTitles.riders) {
                    await showAdminRecords("riders");
                }
            } catch (error) {
                console.error("Could not update account status.", error);
                showToast(error.message || "Could not update account status.", "error");
            }
        }

        // Sound Effects via Web Audio API
        function playChime() {
            try {
                const ctx = new (window.AudioContext || window.webkitAudioContext)();
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = "sine";
                osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
                osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.2); // A5
                gain.gain.setValueAtTime(0.1, ctx.currentTime);
                gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.25);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start();
                osc.stop(ctx.currentTime + 0.25);
            } catch (e) {
                // Audio context muted or unsupported
            }
        }

        // Toasts
        function showToast(message, type = "success") {
            const container = document.getElementById("toastContainer");
            const toast = document.createElement("div");
            const bgColor = type === "success" ? "bg-emerald-600" : "bg-spink-600";
            toast.className = `${bgColor} text-white px-4 py-3 rounded-xl shadow-xl text-sm font-semibold flex items-center justify-between toast-slide pointer-events-auto`;
            toast.innerHTML = `<span>${message}</span> <button onclick="this.parentElement.remove()" class="ml-3 font-bold">✕</button>`;
            container.appendChild(toast);
            playChime();
            setTimeout(() => { toast.remove(); }, 4000);
        }

        let confirmationDialogSequence = 0;

        function showConfirmation({
            title,
            message,
            confirmLabel,
            danger = false,
            summaryRows = [],
            highlightedTotal,
            footerMessage
        }) {
            return new Promise(resolve => {
                const previousFocus = document.activeElement;
                const dialogId = `confirmation-dialog-${++confirmationDialogSequence}`;
                const overlay = document.createElement("div");
                overlay.className = "fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/50 p-4";

                const dialog = document.createElement("section");
                dialog.className = "w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl";
                dialog.setAttribute("role", "dialog");
                dialog.setAttribute("aria-modal", "true");
                dialog.setAttribute("aria-labelledby", `${dialogId}-title`);
                dialog.setAttribute("aria-describedby", `${dialogId}-message`);

                const heading = document.createElement("h2");
                heading.id = `${dialogId}-title`;
                heading.className = "text-xl font-bold text-slate-800";
                heading.textContent = title;

                const detail = document.createElement("p");
                detail.id = `${dialogId}-message`;
                detail.className = "mt-3 whitespace-pre-line text-sm leading-6 text-slate-600";
                detail.textContent = message;

                let summary;
                if (summaryRows.length || highlightedTotal) {
                    summary = document.createElement("div");
                    summary.className = "mt-4 space-y-2 rounded-xl bg-slate-50 p-4 text-sm";

                    summaryRows.forEach(row => {
                        const summaryRow = document.createElement("div");
                        summaryRow.className = "flex justify-between gap-3 text-slate-600";

                        const label = document.createElement("span");
                        label.textContent = row.label;

                        const value = document.createElement("span");
                        value.className = "font-semibold";
                        value.textContent = row.value;

                        summaryRow.append(label, value);
                        summary.appendChild(summaryRow);
                    });

                    if (highlightedTotal) {
                        const totalRow = document.createElement("div");
                        totalRow.className = "flex items-center justify-between gap-3 border-t border-rose-200 bg-rose-50 px-3 py-2";

                        const totalLabel = document.createElement("span");
                        totalLabel.className = "font-bold text-slate-700";
                        totalLabel.textContent = "Order total";

                        const totalValue = document.createElement("span");
                        totalValue.className = "text-xl font-black text-spink-600";
                        totalValue.textContent = highlightedTotal;

                        totalRow.append(totalLabel, totalValue);
                        summary.appendChild(totalRow);
                    }
                }

                let footer;
                if (footerMessage) {
                    footer = document.createElement("p");
                    footer.className = "mt-4 text-sm font-semibold text-slate-700";
                    footer.textContent = footerMessage;
                }

                const actions = document.createElement("div");
                actions.className = "mt-6 flex justify-end gap-3";

                const cancelButton = document.createElement("button");
                cancelButton.type = "button";
                cancelButton.className = "rounded-xl bg-slate-100 px-4 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-200";
                cancelButton.textContent = "Cancel";

                const confirmButton = document.createElement("button");
                confirmButton.type = "button";
                confirmButton.className = danger
                    ? "rounded-xl bg-rose-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-rose-700"
                    : "rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-emerald-700";
                confirmButton.textContent = confirmLabel;

                actions.append(cancelButton, confirmButton);
                dialog.append(heading, detail);
                if (summary) {
                    dialog.appendChild(summary);
                }
                if (footer) {
                    dialog.appendChild(footer);
                }
                dialog.appendChild(actions);
                overlay.appendChild(dialog);
                document.body.appendChild(overlay);

                let settled = false;
                const finish = confirmed => {
                    if (settled) {
                        return;
                    }
                    settled = true;
                    document.removeEventListener("keydown", handleKeydown);
                    overlay.remove();
                    if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
                        previousFocus.focus();
                    }
                    resolve(confirmed);
                };
                const handleKeydown = event => {
                    if (event.key === "Escape") {
                        event.preventDefault();
                        finish(false);
                    } else if (event.key === "Tab") {
                        event.preventDefault();
                        (document.activeElement === cancelButton ? confirmButton : cancelButton).focus();
                    }
                };

                cancelButton.addEventListener("click", () => finish(false));
                confirmButton.addEventListener("click", () => finish(true));
                overlay.addEventListener("click", event => {
                    if (event.target === overlay) {
                        finish(false);
                    }
                });
                document.addEventListener("keydown", handleKeydown);
                cancelButton.focus();
            });
        }

        // Synchronization across tabs
        window.addEventListener('storage', async (e) => {
            if (e.key === "atudtaOrders") {
                try {
                    await loadOrdersFromDatabase();
                    renderAll();
                } catch (error) {
                    console.error("Could not refresh orders from MongoDB.", error);
                    showToast(error.message || "Could not refresh orders from MongoDB.", "error");
                }
            }
            if (e.key === "atudtaProducts") {
                try {
                    await loadProductsFromDatabase();
                    renderAll();
                    showToast("Product inventory refreshed from the database.");
                } catch (error) {
                    console.error("Could not refresh product inventory.", error);
                    showToast(error.message || "Could not refresh product inventory.", "error");
                }
            }
        });

        function saveData() {
            localStorage.setItem("atudtaUsers", JSON.stringify(users));
            localStorage.setItem("atudtaProducts", JSON.stringify(products));
            saveCartForCurrentUser();
        }

        // ==========================================
        // PAGE & AUTHENTICATION NAVIGATION LOGIC
        // ==========================================
        const rolePages = { Vendor: "vendor.html", Customer: "products.html", Rider: "rider.html", Admin: "admin.html" };
        const pageRoutes = {
            loginPage: "login.html",
            signupPage: "signup.html",
            customerPage: "customer.html",
            productsPage: "products.html",
            paymentPage: "payment.html",
            reviewsPage: "reviews.html",
            vendorPage: "vendor.html",
            riderPage: "rider.html",
            deliveryPage: "delivery.html"
        };
        let checkoutDraft = JSON.parse(sessionStorage.getItem("atudtaCheckoutDraft") || "null");

        function getVendorBusinessId(vendor) {
            const stallNumber = String(vendor?.stallNumber || "").trim().toLowerCase().replace(/\s+/g, " ");
            const stallName = String(vendor?.stallName || "").trim().toLowerCase().replace(/\s+/g, " ");
            return stallNumber && stallName
                ? `stall:${stallNumber}|${stallName}`
                : `vendor:${vendor?.id || ""}`;
        }

        function getProductBusinessId(product) {
            if (product.businessId) {
                return product.businessId;
            }
            const owner = users.find(user => user.id === product.vendorId);
            return owner ? getVendorBusinessId(owner) : `vendor:${product.vendorId || ""}`;
        }

        function isProductInCurrentVendorBusiness(product) {
            return Boolean(currentUser?.role === "Vendor" &&
                getProductBusinessId(product) === getVendorBusinessId(currentUser));
        }

        function getOrderItemsForCurrentVendorBusiness(order) {
            if (!currentUser || currentUser.role !== "Vendor") {
                return [];
            }
            return (order.items || []).filter(item => {
                if (item.businessId) {
                    return item.businessId === getVendorBusinessId(currentUser);
                }
                const product = products.find(candidate => candidate.id === item.productId);
                return product && isProductInCurrentVendorBusiness(product);
            });
        }

        function isOrderInCurrentVendorBusiness(order) {
            return getOrderItemsForCurrentVendorBusiness(order).length > 0;
        }

        function updateSignupRoleFields() {
            const role = document.getElementById("signupRole").value;
            const roleFields = {
                Vendor: document.getElementById("vendorSignupFields"),
                Rider: document.getElementById("riderSignupFields")
            };

            Object.entries(roleFields).forEach(([fieldRole, container]) => {
                const isVisible = role === fieldRole;
                container.classList.toggle("hidden", !isVisible);
                container.querySelectorAll("input, select").forEach(field => {
                    field.required = isVisible;
                });
            });
        }

        document.getElementById("signupRole")?.addEventListener("change", updateSignupRoleFields);
        if (document.getElementById("signupRole")) {
            updateSignupRoleFields();
        }

        function capitalizeFirstLetter(value) {
            return value.replace(/^(\s*)(\p{L})/u, (_, whitespace, firstLetter) => whitespace + firstLetter.toLocaleUpperCase());
        }

        ["signupFirstName", "signupMiddleName", "signupLastName", "adminName"].forEach(id => {
            const input = document.getElementById(id);
            input?.addEventListener("input", function() {
                const cursor = this.selectionStart;
                const capitalized = capitalizeFirstLetter(this.value);
                if (this.value !== capitalized) {
                    this.value = capitalized;
                    if (cursor !== null) {
                        this.setSelectionRange(cursor, cursor);
                    }
                }
            });
        });

        document.getElementById("signupEmail")?.addEventListener("input", function() {
            this.value = this.value.trim().toLowerCase();
        });
        document.getElementById("loginEmail")?.addEventListener("input", function() {
            this.value = this.value.trim().toLowerCase();
        });

        function updateLoginButton() {
            const emailInput = document.getElementById("loginEmail");
            const passwordInput = document.getElementById("loginPassword");
            const button = document.getElementById("loginSubmitButton");
            if (!emailInput || !passwordInput || !button) {
                return;
            }
            const email = emailInput.value.trim();
            const password = passwordInput.value;
            const canSubmit = email.length > 0 && password.length > 0;

            button.disabled = !canSubmit;
            button.classList.toggle("bg-sage-600", canSubmit);
            button.classList.toggle("hover:bg-sage-700", canSubmit);
            button.classList.toggle("bg-slate-300", !canSubmit);
            button.classList.toggle("text-slate-500", !canSubmit);
            button.classList.toggle("cursor-not-allowed", !canSubmit);
        }

        document.getElementById("loginEmail")?.addEventListener("input", updateLoginButton);
        document.getElementById("loginPassword")?.addEventListener("input", updateLoginButton);
        if (document.getElementById("loginSubmitButton")) {
            updateLoginButton();
        }

        function togglePasswordVisibility(inputId, button) {
            const input = document.getElementById(inputId);
            const shouldShow = input.type === "password";
            input.type = shouldShow ? "text" : "password";
            button.setAttribute("aria-label", shouldShow ? "Hide password" : "Show password");
            button.setAttribute("aria-pressed", String(shouldShow));
            button.innerHTML = `<i class="fa-solid ${shouldShow ? "fa-eye-slash" : "fa-eye"}"></i>`;
        }

        function showPage(pageId) {
            const route = pageRoutes[pageId];
            if (!route) {
                throw new Error(`Unknown page route: ${pageId}`);
            }
            window.location.assign(route);
        }

        function renderAuthHeaderButtons() {
            const container = document.getElementById("headerAuthButtons");
            container.replaceChildren();
            if (currentUser) {
                const customerPage = document.getElementById("customerPage");
                if (currentUser.role === "Customer" && customerPage &&
                    document.getElementById("customerCatalogLayout")) {
                    const sidebarToggle = document.createElement("button");
                    sidebarToggle.id = "customerSidebarToggle";
                    sidebarToggle.type = "button";
                    sidebarToggle.className = "glass-card w-10 h-10 rounded-full shadow-sm text-sage-800 hover:bg-sage-50 transition flex items-center justify-center";
                    sidebarToggle.setAttribute("aria-expanded", "false");
                    sidebarToggle.setAttribute("aria-label", "Open customer menu");
                    sidebarToggle.title = "Open customer menu";
                    sidebarToggle.innerHTML = '<i class="fa-solid fa-bars text-lg" aria-hidden="true"></i>';
                    sidebarToggle.addEventListener("click", toggleCustomerSidebar);
                    container.appendChild(sidebarToggle);
                }

                const profileButton = document.createElement("button");
                profileButton.type = "button";
                profileButton.className = "w-10 h-10 rounded-full bg-white/15 text-white shadow hover:bg-white/25 transition flex items-center justify-center";
                profileButton.setAttribute("aria-label", "Settings");
                profileButton.title = "Settings";
                profileButton.innerHTML = '<i class="fa-solid fa-gear text-lg" aria-hidden="true"></i>';
                profileButton.addEventListener("click", () => toggleSettingsModal(true));

                const logoutButton = document.createElement("button");
                logoutButton.type = "button";
                logoutButton.className = "text-xs bg-rose-500 hover:bg-rose-600 text-white font-bold px-3 py-1.5 rounded-lg transition";
                logoutButton.textContent = "Logout";
                logoutButton.addEventListener("click", logout);
                container.append(profileButton, logoutButton);
            }
        }

        function addProfileDetail(label, value) {
            if (!value) {
                return;
            }

            const row = document.createElement("div");
            row.className = "flex justify-between gap-4 border-b border-slate-100 pb-2";
            const term = document.createElement("dt");
            term.className = "font-semibold text-slate-500";
            term.textContent = label;
            const description = document.createElement("dd");
            description.className = "text-right text-slate-800";
            description.textContent = value;
            row.append(term, description);
            document.getElementById("profileRoleDetails").appendChild(row);
        }

        function profileAddressValue(user) {
            return user.address ||
                [user.houseNumber, user.streetName, user.purok, user.barangay, "Polangui", "Albay"]
                    .filter(Boolean).join(", ");
        }

        function createSettingsMenuItem(label, description, iconClass, onClick, className = "") {
            const button = document.createElement("button");
            button.type = "button";
            button.className = `flex w-full items-center gap-4 rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-emerald-300 hover:bg-emerald-50 ${className}`;
            const icon = document.createElement("i");
            icon.className = `${iconClass} w-5 text-center text-emerald-700`;
            icon.setAttribute("aria-hidden", "true");
            const text = document.createElement("span");
            text.className = "min-w-0 flex-1";
            const title = document.createElement("span");
            title.className = "block font-semibold text-slate-800";
            title.textContent = label;
            const detail = document.createElement("span");
            detail.className = "mt-0.5 block text-xs text-slate-500";
            detail.textContent = description;
            text.append(title, detail);
            const arrow = document.createElement("i");
            arrow.className = "fa-solid fa-chevron-right text-xs text-slate-400";
            arrow.setAttribute("aria-hidden", "true");
            button.append(icon, text, arrow);
            button.addEventListener("click", onClick);
            return button;
        }

        function ensureSettingsInterface() {
            const modalContent = document.querySelector("#profileModal > .glass-card");
            let profileView = document.getElementById("profileDetailsView");
            if (profileView) {
                return;
            }

            const closeButton = modalContent.querySelector('button[aria-label="Close profile"]');
            profileView = document.createElement("section");
            profileView.id = "profileDetailsView";
            profileView.className = "hidden";
            [...modalContent.children].forEach(child => {
                if (child !== closeButton) {
                    profileView.appendChild(child);
                }
            });

            const settingsHome = document.createElement("section");
            settingsHome.id = "settingsHome";
            settingsHome.className = "space-y-3";
            const settingsTitle = document.createElement("h2");
            settingsTitle.className = "mb-5 text-2xl font-bold text-sage-800";
            settingsTitle.textContent = "Settings";
            settingsHome.appendChild(settingsTitle);
            settingsHome.append(
                createSettingsMenuItem("My Profile", "View or update your profile details", "fa-solid fa-user", () => toggleProfileModal(true)),
                createSettingsMenuItem("Privacy and Policy", "Learn how account and order data is handled", "fa-solid fa-shield-halved", () => showSettingsView("settingsPrivacy")),
                ...(currentUser.role === "Vendor" ? [
                    createSettingsMenuItem(
                        "Fresh Produce Agreement",
                        "Review product honesty and freshness terms",
                        "fa-solid fa-file-contract",
                        () => openVendorAgreementSettings()
                    ),
                    createSettingsMenuItem(
                        "Monthly Sales",
                        "View completed and paid product sales",
                        "fa-solid fa-chart-line",
                        () => openVendorSalesSettings()
                    )
                ] : []),
                createSettingsMenuItem("Account deletion", "Delete your account and sign out", "fa-solid fa-user-slash", event => deleteAccount(event), "border-rose-200 hover:border-rose-300 hover:bg-rose-50")
            );

            const privacyView = document.createElement("section");
            privacyView.id = "settingsPrivacy";
            privacyView.className = "hidden space-y-4";
            const backButton = document.createElement("button");
            backButton.type = "button";
            backButton.className = "mb-2 text-sm font-semibold text-emerald-700 hover:text-emerald-800";
            backButton.textContent = "← Settings";
            backButton.addEventListener("click", () => showSettingsView("settingsHome"));
            const privacyTitle = document.createElement("h2");
            privacyTitle.className = "text-2xl font-bold text-sage-800";
            privacyTitle.textContent = "Privacy and Policy";
            const privacyIntro = document.createElement("p");
            privacyIntro.className = "text-sm leading-6 text-slate-600";
            privacyIntro.textContent = "AtudTA uses account and marketplace information to provide its wet market ordering and delivery features.";
            const privacyList = document.createElement("ul");
            privacyList.className = "list-disc space-y-2 pl-5 text-sm leading-6 text-slate-600";
            [
                "Account details such as your name, email, contact number, address, and role are used to identify your account and support orders and deliveries.",
                "Vendor stall information, product listings, orders, payments, deliveries, and reviews are stored in the platform database to operate marketplace features.",
                "Vendor agreement acceptance and delivered, paid order totals are recorded to provide the monthly sales report.",
                "Your profile details can be reviewed and updated from Settings. Do not share your password with others.",
                "If you delete your account, it is marked as deleted in the database, your active sessions are revoked, and you can no longer sign in. Existing marketplace records may remain for operational history."
            ].forEach(text => {
                const item = document.createElement("li");
                item.textContent = text;
                privacyList.appendChild(item);
            });
            privacyView.append(backButton, privacyTitle, privacyIntro, privacyList);

            const vendorAgreementView = document.createElement("section");
            vendorAgreementView.id = "settingsVendorAgreement";
            vendorAgreementView.className = "hidden space-y-4";
            vendorAgreementView.innerHTML = `
                <button type="button" class="mb-2 text-sm font-semibold text-emerald-700 hover:text-emerald-800">← Settings</button>
                <h2 class="text-2xl font-bold text-sage-800">Fresh Produce &amp; Honest Listings Agreement</h2>
                <p class="text-sm leading-6 text-slate-600">Please review each term. These standards help customers know what to expect from products listed on AtudTA.</p>
                <ol id="vendorAgreementTerms" class="list-decimal space-y-3 rounded-xl border border-emerald-100 bg-emerald-50 p-5 pl-10 text-sm leading-6 text-slate-700">
                    <li>Loading agreement terms...</li>
                </ol>
                <p id="vendorAgreementStatus" class="text-sm font-semibold text-slate-700" aria-live="polite">Loading agreement status...</p>
                <div id="vendorAgreementAcceptanceControls" class="space-y-3 rounded-xl border border-slate-200 p-4">
                    <label class="flex items-start gap-2 text-sm leading-6 text-slate-700">
                        <input id="vendorAgreementConfirmation" type="checkbox" class="mt-1 accent-emerald-600">
                        <span>I have read and agree to these fresh produce and honest listing terms.</span>
                    </label>
                    <button id="vendorAgreementAcceptButton" type="button" disabled class="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300">
                        Accept agreement
                    </button>
                </div>
            `;
            vendorAgreementView.querySelector("button").addEventListener("click", () => showSettingsView("settingsHome"));
            vendorAgreementView.querySelector("#vendorAgreementConfirmation").addEventListener("change", event => {
                vendorAgreementView.querySelector("#vendorAgreementAcceptButton").disabled = !event.currentTarget.checked;
            });
            vendorAgreementView.querySelector("#vendorAgreementAcceptButton").addEventListener("click", acceptVendorAgreement);

            const vendorSalesView = document.createElement("section");
            vendorSalesView.id = "settingsVendorSales";
            vendorSalesView.className = "hidden space-y-4";
            vendorSalesView.innerHTML = `
                <button type="button" class="mb-2 text-sm font-semibold text-emerald-700 hover:text-emerald-800">← Settings</button>
                <h2 class="text-2xl font-bold text-sage-800">Monthly Sales</h2>
                <p class="text-sm leading-6 text-slate-600">Sales include delivered, paid product orders for this calendar month. Delivery fees are excluded; AtudTA does not deduct a platform fee.</p>
                <section class="grid grid-cols-1 gap-3 sm:grid-cols-2" aria-label="Monthly vendor sales">
                    <article class="rounded-xl border border-slate-200 p-4"><p id="vendorSalesPeriod" class="text-xs font-bold uppercase text-slate-500">This month</p><p id="vendorMonthlySales" class="mt-1 text-xl font-extrabold text-emerald-700">₱0.00</p><p class="text-xs text-slate-500">Paid product sales</p></article>
                    <article class="rounded-xl border border-slate-200 p-4"><p class="text-xs font-bold uppercase text-slate-500">Completed, paid orders</p><p id="vendorPaidOrders" class="mt-1 text-xl font-extrabold text-sky-700">0</p><p class="text-xs text-slate-500">Orders delivered this month</p></article>
                </section>
                <p id="vendorSalesStatus" class="text-sm font-semibold text-slate-700" aria-live="polite">Loading sales...</p>
            `;
            vendorSalesView.querySelector("button").addEventListener("click", () => showSettingsView("settingsHome"));

            const profileBackButton = document.createElement("button");
            profileBackButton.type = "button";
            profileBackButton.className = "mb-2 text-sm font-semibold text-emerald-700 hover:text-emerald-800";
            profileBackButton.textContent = "← Settings";
            profileBackButton.addEventListener("click", () => showSettingsView("settingsHome"));
            profileView.insertBefore(profileBackButton, profileView.firstChild);

            modalContent.append(settingsHome, privacyView, profileView, vendorAgreementView, vendorSalesView);
        }

        function showSettingsView(viewId) {
            ensureSettingsInterface();
            ["settingsHome", "settingsPrivacy", "profileDetailsView", "settingsVendorAgreement", "settingsVendorSales"].forEach(id => {
                document.getElementById(id).classList.toggle("hidden", id !== viewId);
            });
        }

        function openVendorAgreementSettings() {
            toggleSettingsModal(true);
            showSettingsView("settingsVendorAgreement");
            void loadVendorAgreementSettings();
        }

        function openVendorSalesSettings() {
            toggleSettingsModal(true);
            showSettingsView("settingsVendorSales");
            void loadVendorSalesSettings();
        }

        function toggleSettingsModal(open) {
            const modal = document.getElementById("profileModal");
            if (!modal) {
                return;
            }
            if (open) {
                if (!currentUser) {
                    return;
                }
                ensureSettingsInterface();
                showSettingsView("settingsHome");
            }
            modal.classList.toggle("hidden", !open);
        }

        function updateVendorAgreementState(agreement) {
            currentVendorAgreementVersion = agreement.version;
            vendorAgreementAccepted = agreement.accepted;
            document.getElementById("vendorAgreementNotice")
                ?.classList.toggle("hidden", vendorAgreementAccepted);
        }

        async function loadVendorAgreementStatus() {
            try {
                const result = await apiRequest("/api/vendor/earnings");
                updateVendorAgreementState(result.agreement);
            } catch (error) {
                console.error("Could not load vendor agreement status.", error);
                showToast(error.message || "Could not load vendor agreement status.", "error");
            }
        }

        async function loadVendorAgreementSettings() {
            try {
                const result = await apiRequest("/api/vendor/earnings");
                const { agreement } = result;
                updateVendorAgreementState(agreement);
                if (!Array.isArray(agreement.terms)) {
                    throw new Error("Agreement terms are unavailable. Reload Settings and try again.");
                }
                const termsList = document.getElementById("vendorAgreementTerms");
                termsList.replaceChildren();
                agreement.terms.forEach(term => {
                    const item = document.createElement("li");
                    item.className = "pl-1";
                    const title = document.createElement("h3");
                    title.className = "font-bold text-sage-800";
                    title.textContent = term.title;
                    const description = document.createElement("p");
                    description.className = "mt-1";
                    description.textContent = term.description;
                    item.append(title, description);
                    termsList.appendChild(item);
                });
                document.getElementById("vendorAgreementStatus").textContent = agreement.accepted
                    ? `Fresh produce agreement accepted on ${new Date(agreement.acceptedAt).toLocaleString()}.`
                    : "Agreement not accepted. Accept it to list products and continue selling.";
                document.getElementById("vendorAgreementAcceptanceControls").classList.toggle("hidden", agreement.accepted);
                document.getElementById("vendorAgreementConfirmation").checked = false;
                document.getElementById("vendorAgreementAcceptButton").disabled = true;
            } catch (error) {
                console.error("Could not load vendor agreement.", error);
                document.getElementById("vendorAgreementStatus").textContent =
                    error.message || "Could not load vendor agreement.";
            }
        }

        async function loadVendorSalesSettings() {
            try {
                const result = await apiRequest("/api/vendor/earnings");
                const { earnings } = result;
                document.getElementById("vendorSalesPeriod").textContent = earnings.period;
                document.getElementById("vendorMonthlySales").textContent =
                    `₱${Number(earnings.eligibleProductSubtotal).toFixed(2)}`;
                document.getElementById("vendorPaidOrders").textContent = String(earnings.eligibleOrderCount);
                document.getElementById("vendorSalesStatus").textContent =
                    "Sales count only orders delivered and marked as paid.";
            } catch (error) {
                console.error("Could not load vendor sales.", error);
                document.getElementById("vendorSalesStatus").textContent =
                    error.message || "Could not load vendor sales.";
            }
        }

        async function acceptVendorAgreement() {
            const confirmation = document.getElementById("vendorAgreementConfirmation");
            const button = document.getElementById("vendorAgreementAcceptButton");
            if (!confirmation.checked || !currentVendorAgreementVersion) {
                return;
            }

            button.disabled = true;
            try {
                await apiRequest("/api/vendor/agreement/accept", {
                    method: "POST",
                    body: JSON.stringify({ version: currentVendorAgreementVersion })
                });
            } catch (error) {
                console.error("Could not accept vendor agreement.", error);
                button.disabled = !confirmation.checked;
                showToast(error.message || "Could not accept the vendor agreement.", "error");
                return;
            }

            showToast("Vendor agreement accepted.");
            await loadVendorAgreementSettings();
            try {
                await loadProductsFromDatabase();
                await loadOrdersFromDatabase();
                renderAll();
            } catch (error) {
                console.error("Agreement was accepted, but vendor data could not be refreshed.", error);
                showToast("Agreement accepted, but your product and order lists could not be refreshed.", "error");
            }
        }

        function createProfileEditField(form, id, labelText, value, options = {}) {
            const wrapper = document.createElement("div");
            const label = document.createElement("label");
            label.htmlFor = id;
            label.className = "mb-1 block text-xs font-semibold uppercase text-slate-600";
            label.textContent = labelText;

            const input = document.createElement("input");
            input.id = id;
            input.name = id;
            input.type = options.type || "text";
            input.value = value || "";
            input.required = true;
            input.autocomplete = options.autocomplete || "off";
            input.className = "w-full rounded-xl border border-slate-300 px-4 py-2.5 transition focus:outline-none focus:ring-2 focus:ring-sage-500";
            if (options.pattern) {
                input.pattern = options.pattern;
            }
            if (options.inputmode) {
                input.inputMode = options.inputmode;
            }
            if (options.title) {
                input.title = options.title;
            }

            wrapper.append(label, input);
            form.appendChild(wrapper);
        }

        function ensureProfileEditor() {
            const modalContent = document.getElementById("profileDetailsView") ||
                document.querySelector("#profileModal > .glass-card");
            let editor = document.getElementById("profileEditForm");
            if (editor) {
                return editor;
            }

            const container = document.createElement("div");
            container.id = "profileEditContainer";
            container.className = "mt-5";
            const editButton = document.createElement("button");
            editButton.type = "button";
            editButton.className = "rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-emerald-700";
            editButton.textContent = "Edit Profile";

            editor = document.createElement("form");
            editor.id = "profileEditForm";
            editor.className = "hidden space-y-4";
            editor.addEventListener("submit", saveUserProfile);

            const heading = document.createElement("h3");
            heading.className = "font-bold text-slate-800";
            heading.textContent = "Update Profile";
            editor.appendChild(heading);
            createProfileEditField(editor, "profileEditName", "Full Name", "", { autocomplete: "name" });
            createProfileEditField(editor, "profileEditContact", "Contact Number", "", {
                autocomplete: "tel",
                inputmode: "numeric",
                pattern: "09[0-9]{9}",
                title: "Enter an 11-digit number starting with 09."
            });
            createProfileEditField(editor, "profileEditAddress", "Complete Address", "", {
                autocomplete: "street-address"
            });

            const vendorFields = [
                ["profileEditBusinessRole", "Role in the Business"],
                ["profileEditBadgeNumber", "Badge Number"],
                ["profileEditStallNumber", "Stall Number"],
                ["profileEditStallName", "Stall Name"],
                ["profileEditBirNumber", "BIR Number"]
            ];
            vendorFields.forEach(([id, label]) => {
                createProfileEditField(editor, id, label, "");
            });
            const badgeNumberInput = editor.querySelector("#profileEditBadgeNumber");
            badgeNumberInput.pattern = "\\d{3}-\\d{3}-\\d{3}";
            badgeNumberInput.title = "Use the 111-222-333 format.";

            createProfileEditField(editor, "profileEditLicenseNumber", "Driver's License Number", "");
            const licenseNumberInput = editor.querySelector("#profileEditLicenseNumber");
            licenseNumberInput.pattern = "[A-Za-z0-9]{12}";
            licenseNumberInput.title = "Enter 12 letters and/or numbers.";

            const actions = document.createElement("div");
            actions.className = "flex justify-end gap-2";
            const cancelButton = document.createElement("button");
            cancelButton.type = "button";
            cancelButton.className = "rounded-xl bg-slate-100 px-4 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-200";
            cancelButton.textContent = "Cancel";
            cancelButton.addEventListener("click", closeProfileEditor);
            const saveButton = document.createElement("button");
            saveButton.type = "submit";
            saveButton.className = "rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-emerald-700";
            saveButton.textContent = "Save Profile";
            actions.append(cancelButton, saveButton);
            editor.appendChild(actions);

            editButton.addEventListener("click", () => openProfileEditor(editor, editButton));
            container.append(editButton, editor);
            modalContent.appendChild(container);
            document.getElementById("profileAddressEditButton")?.remove();
            document.getElementById("profileAddressEditor")?.remove();
            return editor;
        }

        async function deleteAccount(event) {
            if (!currentUser) {
                return;
            }
            if (!await showConfirmation({
                title: "Delete your account",
                message: "You will no longer be able to sign in. The account record will be retained in the database as deleted.",
                confirmLabel: "Delete Account",
                danger: true
            })) {
                return;
            }

            const button = event.currentTarget;
            button.disabled = true;
            try {
                await apiRequest("/api/auth/profile", { method: "DELETE" });
                users = users.filter(user => user.id !== currentUser.id);
                try {
                    localStorage.setItem("atudtaUsers", JSON.stringify(users));
                } catch (error) {
                    console.error("Deleted account could not be removed from this browser's cached users.", error);
                }
                sessionStorage.removeItem("atudtaAuthToken");
                sessionStorage.removeItem("atudtaSession");
                showToast("Your account has been deleted.");
                window.setTimeout(() => window.location.replace("login.html"), 1800);
            } catch (error) {
                button.disabled = false;
                console.error("Could not delete account.", error);
                showToast(error.message || "Could not delete your account.", "error");
            }
        }

        function openProfileEditor(editor, editButton) {
            if (!currentUser) {
                return;
            }

            document.getElementById("profileEditName").value = currentUser.name || "";
            document.getElementById("profileEditContact").value = currentUser.contact || currentUser.contactNumber || "";
            document.getElementById("profileEditAddress").value = profileAddressValue(currentUser);
            document.getElementById("profileEditBusinessRole").value = currentUser.businessRole || "";
            document.getElementById("profileEditBadgeNumber").value = currentUser.badgeNumber || "";
            document.getElementById("profileEditStallNumber").value = currentUser.stallNumber || "";
            document.getElementById("profileEditStallName").value = currentUser.stallName || "";
            document.getElementById("profileEditBirNumber").value = currentUser.birNumber || "";
            document.getElementById("profileEditLicenseNumber").value = currentUser.licenseNumber || "";

            const isVendor = currentUser.role === "Vendor";
            const isRider = currentUser.role === "Rider";
            ["profileEditBusinessRole", "profileEditBadgeNumber", "profileEditStallNumber", "profileEditStallName", "profileEditBirNumber"]
                .forEach(id => {
                    const input = document.getElementById(id);
                    input.parentElement.classList.toggle("hidden", !isVendor);
                    input.required = isVendor;
                    input.disabled = !isVendor;
                });
            const licenseInput = document.getElementById("profileEditLicenseNumber");
            licenseInput.parentElement.classList.toggle("hidden", !isRider);
            licenseInput.required = isRider;
            licenseInput.disabled = !isRider;
            editButton.classList.add("hidden");
            editor.classList.remove("hidden");
        }

        function closeProfileEditor() {
            document.getElementById("profileEditForm")?.classList.add("hidden");
            document.querySelector("#profileEditContainer > button")?.classList.remove("hidden");
        }

        async function saveUserProfile(event) {
            event.preventDefault();
            if (!currentUser) {
                return;
            }
            if (!window.confirm("Are you sure you want to save these profile changes?")) {
                return;
            }

            const form = event.currentTarget;
            const submitButton = form.querySelector('button[type="submit"]');
            submitButton.disabled = true;
            const profileUpdates = {
                name: document.getElementById("profileEditName").value.trim(),
                contactNumber: document.getElementById("profileEditContact").value.trim(),
                address: document.getElementById("profileEditAddress").value.trim()
            };
            if (currentUser.role === "Vendor") {
                Object.assign(profileUpdates, {
                    businessRole: document.getElementById("profileEditBusinessRole").value.trim(),
                    badgeNumber: document.getElementById("profileEditBadgeNumber").value.trim(),
                    stallNumber: document.getElementById("profileEditStallNumber").value.trim(),
                    stallName: document.getElementById("profileEditStallName").value.trim(),
                    birNumber: document.getElementById("profileEditBirNumber").value.trim()
                });
            } else if (currentUser.role === "Rider") {
                profileUpdates.licenseNumber = document.getElementById("profileEditLicenseNumber").value.trim();
            }

            try {
                const result = await apiRequest("/api/auth/profile", {
                    method: "PUT",
                    body: JSON.stringify(profileUpdates)
                });
                if (!result.user?.id) {
                    throw new Error("The server did not confirm the profile update.");
                }

                currentUser = { ...currentUser, ...result.user };
                users = users.map(user => user.id === currentUser.id ? currentUser : user);
                let localCopyFailed = false;
                try {
                    saveData();
                } catch (error) {
                    console.error("Profile was updated on the server, but browser data could not be saved.", error);
                    localCopyFailed = true;
                }

                const headerLabel = document.getElementById("headerUserLabel");
                headerLabel.textContent = `${currentUser.name} (${currentUser.role}) - ${currentUser.barangay || "Polangui"}`;
                toggleProfileModal(true);
                showToast(
                    localCopyFailed
                        ? "Your profile was saved, but this browser could not update its local copy."
                        : "Profile updated.",
                    localCopyFailed ? "error" : "success"
                );
            } catch (error) {
                console.error("Could not update profile.", error);
                showToast(error.message || "Could not update your profile.", "error");
            } finally {
                submitButton.disabled = false;
            }
        }

        function toggleProfileModal(open) {
            const modal = document.getElementById("profileModal");
            if (!modal) {
                return;
            }

            if (open) {
                if (!currentUser) {
                    return;
                }

                ensureSettingsInterface();
                document.getElementById("profileName").textContent = currentUser.name || "Not provided";
                document.getElementById("profileRole").textContent = currentUser.role || "Not provided";
                document.getElementById("profileBirthdate").textContent = currentUser.birthdate || "Not provided";
                document.getElementById("profileContact").textContent = currentUser.contact || "Not provided";
                document.getElementById("profileEmail").textContent = currentUser.email || "Not provided";
                const profilePicture = document.getElementById("profilePicture");
                const hasPicture = Boolean(currentUser.profilePicture);
                profilePicture.classList.toggle("hidden", !hasPicture);
                document.getElementById("profilePicturePlaceholder").classList.toggle("hidden", hasPicture);
                if (hasPicture) {
                    profilePicture.src = currentUser.profilePicture;
                } else {
                    profilePicture.removeAttribute("src");
                }

                const roleDetails = document.getElementById("profileRoleDetails");
                roleDetails.replaceChildren();
                ensureProfileEditor();
                closeProfileEditor();
                addProfileDetail("Address", profileAddressValue(currentUser));
                if (currentUser.role === "Vendor") {
                    addProfileDetail("Role in the Business", currentUser.businessRole);
                    addProfileDetail("Badge Number", currentUser.badgeNumber);
                    addProfileDetail("Stall Number", currentUser.stallNumber);
                    addProfileDetail("Stall Name", currentUser.stallName);
                    addProfileDetail("BIR Number", currentUser.birNumber);
                } else if (currentUser.role === "Rider") {
                    addProfileDetail("Driver's License Number", currentUser.licenseNumber);
                }
                showSettingsView("profileDetailsView");
            }

            modal.classList.toggle("hidden", !open);
        }

        document.getElementById("profilePictureInput")?.addEventListener("change", function() {
            const file = this.files[0];
            if (!file) {
                return;
            }
            if (!file.type.startsWith("image/")) {
                showToast("Choose a valid image file.", "error");
                this.value = "";
                return;
            }
            if (file.size > 1024 * 1024) {
                showToast("Profile pictures must be 1 MB or smaller.", "error");
                this.value = "";
                return;
            }

            const reader = new FileReader();
            reader.addEventListener("load", () => {
                if (!currentUser || typeof reader.result !== "string") {
                    return;
                }

                const previousPicture = currentUser.profilePicture;
                currentUser.profilePicture = reader.result;
                users = users.map(user => user.id === currentUser.id ? currentUser : user);
                try {
                    saveData();
                } catch (error) {
                    currentUser.profilePicture = previousPicture;
                    users = users.map(user => user.id === currentUser.id ? currentUser : user);
                    console.error("Could not save profile picture.", error);
                    showToast("Could not save the profile picture. Browser storage may be full.", "error");
                    this.value = "";
                    return;
                }

                renderAuthHeaderButtons();
                toggleProfileModal(true);
                showToast("Profile picture updated.");
                this.value = "";
            });
            reader.addEventListener("error", () => {
                showToast("Could not read the selected image.", "error");
                this.value = "";
            });
            reader.readAsDataURL(file);
        });

        function initializeSignupBirthdatePicker() {
            const field = document.getElementById("signupBirthdateField");
            if (!field) {
                return;
            }

            const dateInput = document.getElementById("signupBirthdate");
            const trigger = document.getElementById("signupBirthdateButton");
            const display = document.getElementById("signupBirthdateDisplay");
            const picker = document.getElementById("signupBirthdatePicker");
            const monthSelect = document.getElementById("signupBirthdateMonth");
            const yearSelect = document.getElementById("signupBirthdateYear");
            const daysGrid = document.getElementById("signupBirthdateDays");
            const today = new Date();
            const currentYear = today.getUTCFullYear();
            const todayValue = today.toISOString().slice(0, 10);
            const months = Array.from({ length: 12 }, (_, month) =>
                new Intl.DateTimeFormat(undefined, { month: "long", timeZone: "UTC" })
                    .format(new Date(Date.UTC(2020, month, 1))));

            months.forEach((month, index) => {
                const option = document.createElement("option");
                option.value = String(index);
                option.textContent = month;
                monthSelect.appendChild(option);
            });
            for (let year = currentYear; year >= 1900; year -= 1) {
                const option = document.createElement("option");
                option.value = String(year);
                option.textContent = String(year);
                yearSelect.appendChild(option);
            }
            monthSelect.value = String(today.getUTCMonth());
            yearSelect.value = String(currentYear);

            const formatDate = value => new Intl.DateTimeFormat(undefined, {
                year: "numeric",
                month: "long",
                day: "numeric",
                timeZone: "UTC"
            }).format(new Date(`${value}T00:00:00.000Z`));

            const closePicker = restoreFocus => {
                picker.classList.add("hidden");
                trigger.setAttribute("aria-expanded", "false");
                if (restoreFocus) {
                    trigger.focus();
                }
            };

            const renderDays = () => {
                const month = Number(monthSelect.value);
                const year = Number(yearSelect.value);
                const firstWeekday = new Date(Date.UTC(year, month, 1)).getUTCDay();
                const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
                daysGrid.replaceChildren();

                for (let index = 0; index < firstWeekday; index += 1) {
                    const spacer = document.createElement("span");
                    spacer.className = "h-9";
                    spacer.setAttribute("aria-hidden", "true");
                    daysGrid.appendChild(spacer);
                }

                for (let day = 1; day <= daysInMonth; day += 1) {
                    const dateValue = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
                    const isSelected = dateInput.value === dateValue;
                    const isFuture = dateValue > todayValue;
                    const dayButton = document.createElement("button");
                    dayButton.type = "button";
                    dayButton.textContent = String(day);
                    dayButton.disabled = isFuture;
                    dayButton.setAttribute("aria-label", formatDate(dateValue));
                    dayButton.setAttribute("aria-pressed", String(isSelected));
                    dayButton.className = `h-9 w-full rounded-lg text-sm transition ${
                        isSelected
                            ? "bg-sage-600 font-bold text-white"
                            : "text-slate-700 hover:bg-sage-50"
                    } disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent`;
                    dayButton.addEventListener("click", () => {
                        dateInput.value = dateValue;
                        display.textContent = formatDate(dateValue);
                        display.classList.remove("text-slate-500");
                        display.classList.add("text-slate-800");
                        trigger.setAttribute("aria-label", `Birthdate: ${formatDate(dateValue)}`);
                        document.getElementById("signupMessage").textContent = "";
                        closePicker(true);
                    });
                    daysGrid.appendChild(dayButton);
                }
            };

            const setCalendarDate = value => {
                const [year, month] = value.split("-").map(Number);
                if (year >= 1900 && year <= currentYear && month >= 1 && month <= 12) {
                    yearSelect.value = String(year);
                    monthSelect.value = String(month - 1);
                }
            };

            const openPicker = () => {
                if (dateInput.value) {
                    setCalendarDate(dateInput.value);
                }
                renderDays();
                picker.classList.remove("hidden");
                trigger.setAttribute("aria-expanded", "true");
                monthSelect.focus();
            };

            monthSelect.addEventListener("change", renderDays);
            yearSelect.addEventListener("change", renderDays);
            trigger.addEventListener("click", () => {
                if (picker.classList.contains("hidden")) {
                    openPicker();
                } else {
                    closePicker(false);
                }
            });
            document.getElementById("signupBirthdateClear").addEventListener("click", () => {
                dateInput.value = "";
                display.textContent = "Choose your birthdate";
                display.classList.add("text-slate-500");
                display.classList.remove("text-slate-800");
                trigger.setAttribute("aria-label", "Choose your birthdate");
                renderDays();
            });
            document.getElementById("signupBirthdateClose").addEventListener("click", () => closePicker(true));
            document.addEventListener("click", event => {
                if (!picker.classList.contains("hidden") && !field.contains(event.target)) {
                    closePicker(false);
                }
            });
            document.addEventListener("keydown", event => {
                if (event.key === "Escape" && !picker.classList.contains("hidden")) {
                    event.preventDefault();
                    closePicker(true);
                }
            });
        }

        initializeSignupBirthdatePicker();

        // SIGN UP FORM
        document.getElementById("signupForm")?.addEventListener("submit", async function(e) {
            e.preventDefault();
            const message = document.getElementById("signupMessage");
            const submitButton = e.currentTarget.querySelector('button[type="submit"]');
            const firstNameInput = document.getElementById("signupFirstName");
            const middleNameInput = document.getElementById("signupMiddleName");
            const lastNameInput = document.getElementById("signupLastName");
            firstNameInput.value = capitalizeFirstLetter(firstNameInput.value);
            middleNameInput.value = capitalizeFirstLetter(middleNameInput.value);
            lastNameInput.value = capitalizeFirstLetter(lastNameInput.value);
            const firstName = firstNameInput.value.trim();
            const middleName = middleNameInput.value.trim();
            const lastName = lastNameInput.value.trim();
            const name = [firstName, middleName, lastName].filter(Boolean).join(" ");
            const contact = document.getElementById("signupContact").value.trim();
            const birthdate = document.getElementById("signupBirthdate").value;
            const address = document.getElementById("signupAddress").value.trim();
            const email = document.getElementById("signupEmail").value.trim().toLowerCase();
            const password = document.getElementById("signupPassword").value;
            const role = document.getElementById("signupRole").value;

            if (!birthdate) {
                message.textContent = "Please choose your birthdate.";
                const birthdateButton = document.getElementById("signupBirthdateButton");
                birthdateButton.focus();
                if (birthdateButton.getAttribute("aria-expanded") !== "true") {
                    birthdateButton.click();
                }
                return;
            }

            if (!Object.hasOwn(rolePages, role)) {
                document.getElementById("signupMessage").textContent = "Please select a valid account role.";
                return;
            }

            if (!address) {
                document.getElementById("signupMessage").textContent = "Please enter your complete address.";
                return;
            }

            const roleDetails = role === "Customer"
                ? {}
                : role === "Vendor"
                    ? {
                        businessRole: document.getElementById("signupBusinessRole").value.trim(),
                        badgeNumber: document.getElementById("signupBadgeNumber").value.trim(),
                        stallNumber: document.getElementById("signupStallNumber").value.trim(),
                        stallName: document.getElementById("signupStallName").value.trim(),
                        birNumber: document.getElementById("signupBirNumber").value.trim()
                    }
                    : {
                        licenseNumber: document.getElementById("signupLicenseNumber").value.trim()
                    };

            if (role === "Vendor" &&
                (!roleDetails.businessRole || !roleDetails.badgeNumber || !roleDetails.stallNumber || !roleDetails.stallName || !roleDetails.birNumber)) {
                document.getElementById("signupMessage").textContent = "Complete your business role, badge number, stall number, stall name, and BIR number.";
                return;
            }
            if (role === "Vendor" && !/^\d{3}-\d{3}-\d{3}$/.test(roleDetails.badgeNumber)) {
                message.textContent = "Badge number must use the 111-222-333 format.";
                document.getElementById("signupBadgeNumber").focus();
                return;
            }

            message.textContent = "";
            submitButton.disabled = true;
            try {
                const result = await apiRequest("/api/register", {
                    method: "POST",
                    body: JSON.stringify({
                        name, contactNumber: contact, birthdate, address, email, password, role, ...roleDetails
                    })
                });

                currentUser = result.user;
                users = users.filter(user => user.id !== currentUser.id);
                users.push(currentUser);
                cart = loadCartForUser(currentUser);
                selectedCartProductIds.clear();
                saveData();
                sessionStorage.setItem("atudtaAuthToken", result.sessionToken);
                sessionStorage.setItem("atudtaSession", currentUser.id);
                document.getElementById("signupForm").reset();
                updateSignupRoleFields();

                showToast(`Account created for ${currentUser.name}!`);
                openDashboard(currentUser.role);
            } catch (error) {
                message.textContent = error.message || "Could not connect to the server. Please try again.";
            } finally {
                submitButton.disabled = false;
            }
        });

        // LOGIN FORM
        document.getElementById("loginForm")?.addEventListener("submit", async function(e) {
            e.preventDefault();
            const email = document.getElementById("loginEmail").value.trim().toLowerCase();
            const password = document.getElementById("loginPassword").value;
            const message = document.getElementById("loginMessage");
            const submitButton = e.currentTarget.querySelector('button[type="submit"]');
            message.textContent = "";
            submitButton.disabled = true;
            try {
                const result = await apiRequest("/api/auth/login", {
                    method: "POST",
                    body: JSON.stringify({ email, password })
                });

                currentUser = result.user;
                users = users.filter(user => user.id !== currentUser.id);
                users.push(currentUser);
                cart = loadCartForUser(currentUser);
                selectedCartProductIds.clear();
                saveData();
                sessionStorage.setItem("atudtaAuthToken", result.sessionToken);
                sessionStorage.setItem("atudtaSession", currentUser.id);
                showToast(`Welcome back, ${currentUser.name}!`);
                openDashboard(currentUser.role);
            } catch (error) {
                message.textContent = error.message || "Could not connect to the server. Please try again.";
            } finally {
                submitButton.disabled = false;
            }
        });

        function openDashboard(role) {
            if (!Object.hasOwn(rolePages, role)) {
                currentUser = null;
                sessionStorage.removeItem("atudtaSession");
                window.location.assign("login.html");
                return;
            }

            window.location.assign(rolePages[role]);
        }

        function logout() {
            currentUser = null;
            cart = [];
            selectedCartProductIds.clear();
            riderCurrentLocation = null;
            riderLocationRequestPending = false;
            riderDeliveryProofFiles.clear();
            clearReviewImageSelection();
            const locationButton = document.getElementById("riderLocationButton");
            if (locationButton) {
                locationButton.disabled = false;
                locationButton.classList.remove("opacity-60", "cursor-not-allowed");
            }
            const locationStatus = document.getElementById("riderLocationStatus");
            if (locationStatus) {
                locationStatus.textContent = "Get your location to review it before accepting a delivery.";
            }
            document.getElementById("riderLocationMapLink")?.classList.add("hidden");
            sessionStorage.removeItem("atudtaSession");
            sessionStorage.removeItem("atudtaAuthToken");
            showPage("loginPage");
        }

        // ==========================================
        // CUSTOMER DASHBOARD (OmniMarket)
        // ==========================================
        function toggleCustomerSidebar() {
            const button = document.getElementById("customerSidebarToggle");
            const isOpening = button.getAttribute("aria-expanded") !== "true";
            ["customerCategoriesPanel", "customerIncomingOrdersPanel", "customerReviewableOrdersPanel", "customerMyReviewsPanel"]
                .forEach(panelId => document.getElementById(panelId).classList.toggle("hidden", !isOpening));
            const layout = document.getElementById("customerCatalogLayout");
            const sidebar = document.getElementById("customerSidebar");
            const content = document.getElementById("customerCatalogContent");
            sidebar.classList.toggle("customer-sidebar-open", isOpening);
            document.getElementById("customerWelcomeBanner").classList.toggle("customer-menu-open", isOpening);
            layout.classList.toggle("lg:grid-cols-4", isOpening);
            sidebar.classList.toggle("lg:col-span-1", isOpening);
            content.classList.toggle("lg:col-span-3", isOpening);
            document.body.classList.toggle("overflow-hidden", isOpening);
            button.setAttribute("aria-expanded", String(isOpening));
            button.setAttribute("aria-label", isOpening ? "Close customer menu" : "Open customer menu");
            button.title = isOpening ? "Close customer menu" : "Open customer menu";
            button.innerHTML = `<i class="fa-solid ${isOpening ? "fa-xmark" : "fa-bars"} text-xl" aria-hidden="true"></i>`;
        }

        function toggleCustomerSidebarSection(button) {
            const content = document.getElementById(button.getAttribute("aria-controls"));
            if (!content) {
                return;
            }

            const isOpening = button.getAttribute("aria-expanded") !== "true";
            content.classList.toggle("hidden", !isOpening);
            button.setAttribute("aria-expanded", String(isOpening));
            button.querySelector("[data-section-chevron]")?.classList.toggle("rotate-180", isOpening);
        }

        function filterCategory(cat) {
            selectedCategory = cat;
            document.querySelectorAll(".categoryBtn").forEach(btn => {
                const isActive = btn.textContent.includes(cat) || (cat === 'All' && btn.textContent.includes('All'));
                btn.className = `categoryBtn w-full text-left px-3 py-2 rounded-xl text-sm font-semibold transition ${
                    isActive ? 'bg-sage-600 text-white' : 'hover:bg-slate-100 text-slate-600'
                }`;
            });
            renderCustomerProducts();
        }

        function renderCustomerProducts() {
            const grid = document.getElementById("customerProductsGrid");
            const search = document.getElementById("productSearchInput").value.toLowerCase();

            const filtered = products.filter(p => {
                const matchesCat = selectedCategory === "All" || p.category === selectedCategory;
                const matchesSearch = p.name.toLowerCase().includes(search);
                return matchesCat && matchesSearch;
            });

            if (filtered.length === 0) {
                grid.innerHTML = `<p class="col-span-full text-center text-slate-400 py-10 font-semibold">No wet market products found.</p>`;
                return;
            }

            const escapeHTML = value => String(value).replace(/[&<>"']/g, character => ({
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#39;"
            })[character]);

            grid.innerHTML = filtered.map(p => {
                const vendor = users.find(user => user.id === p.vendorId);
                const storeName = p.vendorName || vendor?.stallName || "AtudTA Market Vendor";
                const stock = getProductStock(p);
                const isAvailable = p.inStock && (stock === null || stock > 0);
                const stockText = stock === null
                    ? "Stock not set"
                    : `Stock: ${formatQuantity(stock)} ${getStockUnitLabel(p.stockUnit)}`;
                return `
                <div class="glass-card rounded-2xl border border-slate-300 overflow-hidden shadow-xl hover:shadow-2xl transition flex flex-col justify-between">
                    <button type="button" onclick="openProductDetails('${p.id}')" class="w-full p-4 text-left cursor-pointer focus:outline-none focus:ring-2 focus:ring-inset focus:ring-sage-500">
                        <div class="w-full h-32 bg-sage-50 rounded-xl mb-3 flex items-center justify-center text-4xl overflow-hidden">
                            ${p.imageData
                                ? `<img src="${p.imageData}" alt="${p.name}" class="w-full h-full object-cover">`
                                : (p.category === 'Fruits' ? '🍎' : p.img === 'fish' ? '🐟' : p.img === 'pork' ? '🥩' : p.img === 'tomato' ? '🍅' : '🧄')}
                        </div>
                        <span class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 bg-slate-100 text-slate-500 rounded-md">${p.category}</span>
                        <h4 class="font-bold text-slate-800 text-base mt-1">${escapeHTML(p.name)}</h4>
                        <p class="text-xs text-slate-500 mt-1">Store: ${escapeHTML(storeName)}</p>
                        <p class="text-spink-600 font-extrabold text-lg mt-1">₱${p.price.toFixed(2)} / ${getStockUnitLabel(p.stockUnit)}</p>
                        <p class="text-xs font-semibold ${isAvailable ? 'text-emerald-700' : 'text-rose-600'} mt-1">${stockText}</p>
                        <span class="mt-2 inline-block text-xs font-semibold text-sage-700">View product details & customer reviews</span>
                    </button>
                    <div class="p-4 pt-0">
                        <div class="flex items-stretch gap-2">
                            <button type="button" onclick="addToCart('${p.id}')" ${!isAvailable ? 'disabled' : ''}
                                aria-label="${isAvailable ? 'Add to cart' : 'Out of stock'}" title="${isAvailable ? 'Add to cart' : 'Out of stock'}"
                                class="grid w-12 shrink-0 place-items-center rounded-xl bg-spink-400 text-2xl transition hover:bg-spink-600 disabled:bg-slate-200 disabled:opacity-60">
                                <span aria-hidden="true">🛒</span>
                            </button>
                            <button type="button" onclick="buyProductNow('${p.id}')" ${!isAvailable ? 'disabled' : ''}
                                class="flex-1 rounded-xl bg-emerald-600 py-3 text-base font-extrabold text-white shadow-sm transition hover:bg-emerald-700 disabled:bg-slate-200">
                                <i class="fa-solid fa-bolt mr-1" aria-hidden="true"></i> ${isAvailable ? 'Buy Now' : 'Out of Stock'}
                            </button>
                        </div>
                    </div>
                </div>
            `;
            }).join('');
        }

        function addToCart(prodId) {
            const prod = products.find(p => p.id === prodId);
            if (!prod || !prod.inStock) return;

            const existing = cart.find(c => c.productId === prodId);
            const stock = getProductStock(prod);
            const step = getCartQuantityStep(prod);
            const quantityToAdd = existing
                ? step
                : stock !== null && stock < 1 ? stock : 1;
            if (stock !== null && (stock <= 0 || (existing?.quantity || 0) + quantityToAdd > stock + 1e-8)) {
                showToast("There is not enough stock available for that quantity.", "error");
                return;
            }
            if (existing) {
                existing.quantity = Math.round((existing.quantity + quantityToAdd) * 100) / 100;
            } else {
                cart.push({
                    productId: prod.id,
                    name: prod.name,
                    price: prod.price,
                    quantity: quantityToAdd,
                    stockUnit: prod.stockUnit || "piece",
                    vendorId: prod.vendorId,
                    businessId: getProductBusinessId(prod)
                });
            }

            updateCartUI();
            showToast(`Added ${prod.name} to cart!`);
        }

        function buyProductNow(prodId) {
            const product = products.find(item => item.id === prodId);
            if (!currentUser || currentUser.role !== "Customer") {
                showToast("Log in as a customer before buying products.", "error");
                return;
            }
            if (!product || !product.inStock) {
                showToast("This product is no longer available.", "error");
                renderCustomerProducts();
                return;
            }

            const stock = getProductStock(product);
            if (stock !== null && stock <= 0) {
                showToast("This product is out of stock.", "error");
                renderCustomerProducts();
                return;
            }

            const quantity = stock !== null && stock < 1 ? stock : 1;
            checkoutDraft = [{
                productId: product.id,
                name: product.name,
                price: product.price,
                quantity,
                stockUnit: product.stockUnit || "piece",
                vendorId: product.vendorId,
                businessId: getProductBusinessId(product)
            }];
            sessionStorage.setItem("atudtaCheckoutDraft", JSON.stringify(checkoutDraft));
            window.location.assign("payment.html");
        }

        function updateCartUI() {
            saveCartForCurrentUser();
            const cartBadge = document.getElementById("cartBadgeCount");
            cartBadge.textContent = cart.length;
            document.getElementById("customerBannerCartButton")
                ?.setAttribute("aria-label", `View cart, ${cart.length} item${cart.length === 1 ? "" : "s"}`);

            const list = document.getElementById("cartItemsList");
            if (cart.length === 0) {
                list.innerHTML = `<p class="text-center text-slate-400 py-4">Your cart is empty.</p>`;
            } else {
                const escapeHTML = value => String(value).replace(/[&<>"']/g, character => ({
                    "&": "&amp;",
                    "<": "&lt;",
                    ">": "&gt;",
                    '"': "&quot;",
                    "'": "&#39;"
                })[character]);
                list.innerHTML = cart.map(item => {
                    const product = products.find(candidate => candidate.id === item.productId);
                    const vendor = product ? users.find(user => user.id === product.vendorId) : null;
                    const storeName = product?.vendorName || vendor?.stallName || "AtudTA Market Vendor";
                    const image = product?.imageData
                        ? `<img src="${product.imageData}" alt="${escapeHTML(item.name)}" class="w-20 h-20 rounded-xl object-cover">`
                        : `<div class="w-20 h-20 rounded-xl bg-sage-50 flex items-center justify-center text-3xl" aria-label="No product photo">${product?.category === "Fruits" ? "🍎" : product?.img === "fish" ? "🐟" : product?.img === "pork" ? "🥩" : product?.img === "tomato" ? "🍅" : "🧄"}</div>`;
                    return `
                        <article class="py-4 flex items-center gap-3 text-sm">
                            <input type="checkbox" ${selectedCartProductIds.has(item.productId) ? "checked" : ""}
                                onchange="setCartItemSelected('${item.productId}', this.checked)"
                                aria-label="Select ${escapeHTML(item.name)} for checkout"
                                class="h-5 w-5 shrink-0 accent-pink-600">
                            ${image}
                            <div class="min-w-0 flex-1">
                                <p class="font-bold text-slate-800 break-words">${escapeHTML(item.name)}</p>
                                <p class="text-xs text-slate-500 mt-1">${escapeHTML(product?.category || "Product")}</p>
                                <p class="text-xs text-slate-500">Store: ${escapeHTML(storeName)}</p>
                                <p class="text-xs text-slate-500 mt-1">₱${item.price.toFixed(2)} / ${getStockUnitLabel(product?.stockUnit || item.stockUnit)}</p>
                                <div class="flex items-center gap-2 mt-2">
                                    <button type="button" onclick="changeCartQuantity('${item.productId}', -1)"
                                        aria-label="Decrease ${escapeHTML(item.name)} quantity"
                                        class="w-7 h-7 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100 font-bold">−</button>
                                    <span class="min-w-6 text-center font-semibold" aria-label="Quantity">${formatQuantity(item.quantity)} ${getStockUnitLabel(product?.stockUnit || item.stockUnit)}</span>
                                    <button type="button" onclick="changeCartQuantity('${item.productId}', 1)"
                                        ${product && getProductStock(product) !== null && item.quantity >= getProductStock(product) ? "disabled" : ""}
                                        aria-label="Increase ${escapeHTML(item.name)} quantity"
                                        class="w-7 h-7 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-100 font-bold disabled:opacity-40 disabled:cursor-not-allowed">+</button>
                                </div>
                                <p class="font-extrabold text-spink-600 mt-1">Subtotal: ₱${(item.price * item.quantity).toFixed(2)}</p>
                            </div>
                            <button type="button" onclick="removeFromCart('${item.productId}')" aria-label="Remove ${escapeHTML(item.name)} from cart"
                                class="self-start text-rose-600 hover:text-rose-700 hover:bg-rose-50 font-semibold text-xs px-2 py-1 rounded-lg">
                                Delete
                            </button>
                        </article>
                    `;
                }).join("");
            }

            selectedCartProductIds = new Set(cart
                .filter(item => selectedCartProductIds.has(item.productId))
                .map(item => item.productId));
            const selectedItems = cart.filter(item => selectedCartProductIds.has(item.productId));
            const selectAllCheckbox = document.getElementById("selectAllCartItems");
            selectAllCheckbox.disabled = cart.length === 0;
            selectAllCheckbox.checked = cart.length > 0 && selectedItems.length === cart.length;
            selectAllCheckbox.indeterminate = selectedItems.length > 0 && selectedItems.length < cart.length;
            const deleteSelectedButton = document.getElementById("deleteSelectedCartItemsButton");
            deleteSelectedButton.disabled = selectedItems.length === 0;
            deleteSelectedButton.innerHTML = `<i class="fa-solid fa-trash-can mr-1"></i> Delete selected${selectedItems.length ? ` (${selectedItems.length})` : ""}`;
            const totalPrice = selectedItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
            document.getElementById("cartTotalPrice").textContent = `₱${totalPrice.toFixed(2)}`;
            const proceedButton = document.getElementById("proceedToCheckoutButton");
            const selectedQuantity = selectedItems.reduce((sum, item) => sum + item.quantity, 0);
            proceedButton.disabled = selectedItems.length === 0;
            proceedButton.textContent = selectedItems.length
                ? `Continue to checkout (${selectedQuantity} item${selectedQuantity === 1 ? "" : "s"})`
                : "Select products to continue";
            if (!selectedItems.length && !document.getElementById("checkoutDetailsStep").classList.contains("hidden")) {
                returnToCartItems();
            }
        }

        function setCartItemSelected(prodId, isSelected) {
            if (isSelected) {
                selectedCartProductIds.add(prodId);
            } else {
                selectedCartProductIds.delete(prodId);
            }
            updateCartUI();
        }

        function setAllCartItemsSelected(isSelected) {
            selectedCartProductIds = isSelected
                ? new Set(cart.map(item => item.productId))
                : new Set();
            updateCartUI();
        }

        async function removeSelectedCartItems() {
            if (selectedCartProductIds.size === 0) {
                showToast("Select at least one product to delete.", "error");
                return;
            }

            const selectedIds = new Set(selectedCartProductIds);
            const selectedCount = cart.filter(item => selectedIds.has(item.productId)).length;
            if (!await showConfirmation({
                title: "Remove products from cart?",
                message: `Remove ${selectedCount} selected product${selectedCount === 1 ? "" : "s"} from your cart?`,
                confirmLabel: "Remove Products",
                danger: true
            })) {
                return;
            }

            cart = cart.filter(item => !selectedIds.has(item.productId));
            selectedCartProductIds.clear();
            updateCartUI();
            showToast(`${selectedCount} selected product${selectedCount === 1 ? "" : "s"} removed from your cart.`);
        }

        function changeCartQuantity(prodId, change) {
            const item = cart.find(cartItem => cartItem.productId === prodId);
            if (!item) {
                return;
            }
            const product = products.find(candidate => candidate.id === prodId);
            const step = getCartQuantityStep(product || item);
            const stock = product ? getProductStock(product) : null;
            const nextQuantity = Math.round((item.quantity + change * step) * 100) / 100;
            if (change > 0 && stock !== null && nextQuantity > stock + 1e-8) {
                showToast("There is not enough stock available for that quantity.", "error");
                return;
            }
            item.quantity = nextQuantity;
            if (item.quantity <= 0) {
                cart = cart.filter(cartItem => cartItem.productId !== prodId);
                selectedCartProductIds.delete(prodId);
            }
            updateCartUI();
        }

        async function removeFromCart(prodId) {
            const item = cart.find(cartItem => cartItem.productId === prodId);
            if (!item) {
                return;
            }
            if (!await showConfirmation({
                title: "Remove product from cart?",
                message: `Remove "${item.name}" from your cart?`,
                confirmLabel: "Remove Product",
                danger: true
            })) {
                return;
            }

            cart = cart.filter(c => c.productId !== prodId);
            selectedCartProductIds.delete(prodId);
            updateCartUI();
            showToast(`${item.name} was removed from your cart.`);
        }

        function toggleCartModal(open) {
            const modal = document.getElementById("cartModal");
            modal.classList.toggle("hidden", !open);
            if (open) {
                returnToCartItems();
            }
        }

        function startCheckout() {
            const selectedItems = cart
                .filter(item => selectedCartProductIds.has(item.productId))
                .map(item => ({ ...item }));
            if (!currentUser || currentUser.role !== "Customer") {
                showToast("Log in as a customer before checking out.", "error");
                return;
            }
            if (!selectedItems.length) {
                showToast("Select at least one product to continue.", "error");
                return;
            }

            checkoutDraft = selectedItems;
            sessionStorage.setItem("atudtaCheckoutDraft", JSON.stringify(checkoutDraft));
            window.location.assign("payment.html");
        }

        function returnToCartItems() {
            const checkoutDetailsStep = document.getElementById("checkoutDetailsStep");
            const cartItemsStep = document.getElementById("cartItemsStep");
            if (checkoutDetailsStep && cartItemsStep) {
                checkoutDetailsStep.classList.add("hidden");
                cartItemsStep.classList.remove("hidden");
                return;
            }
            window.location.assign("products.html");
        }

        function renderPaymentPage() {
            const list = document.getElementById("paymentSelectedItems");
            if (!list) {
                return;
            }
            if (!currentUser || currentUser.role !== "Customer") {
                return;
            }
            if (!Array.isArray(checkoutDraft) || checkoutDraft.length === 0) {
                list.innerHTML = `<p class="py-3 text-sm text-slate-500">No items selected for checkout. Return to the product page and select items in your cart.</p>`;
                document.querySelector("#checkoutForm button[type='submit']").disabled = true;
                return;
            }

            const escapeHTML = value => String(value).replace(/[&<>"']/g, character => ({
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#39;"
            })[character]);
            list.innerHTML = checkoutDraft.map(item => `
                <div class="py-2 flex justify-between gap-3 text-sm">
                    <span class="font-semibold text-slate-700">${escapeHTML(item.name)} × ${formatQuantity(item.quantity)} ${getStockUnitLabel(item.stockUnit)}</span>
                    <span class="font-bold text-slate-700">₱${(item.price * item.quantity).toFixed(2)}</span>
                </div>
            `).join("");
            const subtotal = checkoutDraft.reduce((sum, item) => sum + item.price * item.quantity, 0);
            document.getElementById("checkoutItemsSubtotal").textContent = `₱${subtotal.toFixed(2)}`;
            document.getElementById("checkoutDeliveryFee").textContent = `₱${DELIVERY_FEE.toFixed(2)}`;
            document.getElementById("checkoutTotalPrice").textContent = `₱${(subtotal + DELIVERY_FEE).toFixed(2)}`;
            document.getElementById("checkoutAddress").value =
                currentUser.address ||
                [currentUser.houseNumber && `House ${currentUser.houseNumber}`, currentUser.streetName,
                    currentUser.purok, currentUser.barangay, "Polangui", "Albay"]
                    .filter(Boolean).join(", ");
        }

        async function handleCheckout(e) {
            e.preventDefault();
            const submitButton = e.currentTarget.querySelector("button[type='submit']");
            if (submitButton.disabled) {
                return;
            }
            if (!currentUser || currentUser.role !== "Customer" ||
                !Array.isArray(checkoutDraft) || checkoutDraft.length === 0) {
                showToast("Your checkout session is empty. Return to products and select items again.", "error");
                return;
            }
            const selectedItems = checkoutDraft;
            const unavailableItem = selectedItems.find(item => {
                const product = products.find(candidate => candidate.id === item.productId);
                const stock = product ? getProductStock(product) : 0;
                return !product || !product.inStock || (stock !== null && (stock <= 0 || item.quantity > stock + 1e-8));
            });
            if (unavailableItem) {
                showToast(`${unavailableItem.name} no longer has enough stock. Please review your cart.`, "error");
                renderCustomerProducts();
                return;
            }

            const itemsSubtotal = selectedItems.reduce((sum, item) => sum + (item.price * item.quantity), 0);
            const totalAmount = itemsSubtotal + DELIVERY_FEE;
            const address = document.getElementById("checkoutAddress").value;
            const paymentMethod = document.getElementById("checkoutPayment").value;
            const itemCount = selectedItems.reduce((sum, item) => sum + item.quantity, 0);
            if (!await showConfirmation({
                title: "Confirm Order",
                message: `Recipient: ${currentUser.name}\nDelivery address: ${address}`,
                confirmLabel: "Place Order",
                summaryRows: [
                    { label: "Items subtotal", value: `₱${itemsSubtotal.toFixed(2)}` },
                    { label: "Delivery fee", value: `₱${DELIVERY_FEE.toFixed(2)}` }
                ],
                highlightedTotal: `₱${totalAmount.toFixed(2)}`,
                footerMessage: `Place this order for ${itemCount} item(s)?`
            })) {
                return;
            }

            submitButton.disabled = true;
            let createdOrder;
            try {
                const result = await apiRequest("/api/orders/place", {
                    method: "POST",
                    body: JSON.stringify({
                        address,
                        paymentMethod,
                        items: selectedItems.map(item => ({
                            productId: item.productId,
                            quantity: item.quantity
                        }))
                    })
                });
                if (!result.order?.databaseId || !Array.isArray(result.order.items)) {
                    throw new Error("The server did not confirm that your order was saved.");
                }
                createdOrder = result.order;
            } catch (error) {
                submitButton.disabled = false;
                console.error("Could not create customer order.", error);
                showToast(error.message || "Could not save your order.", "error");
                return;
            }

            orders.unshift(createdOrder);
            const selectedIds = new Set(selectedItems.map(item => item.productId));
            cart = cart.filter(item => !selectedIds.has(item.productId));
            try {
                saveData();
            } catch (error) {
                console.error("Order was saved to MongoDB, but local cart data could not be updated.", error);
                showToast("Your order was saved, but this browser could not update its cart.", "error");
            }

            sessionStorage.removeItem("atudtaCheckoutDraft");
            checkoutDraft = null;
            try {
                await loadProductsFromDatabase();
            } catch (error) {
                console.error("Order was saved, but product stock could not be refreshed.", error);
                showToast(error.message || "Order saved, but product stock could not be refreshed.", "error");
            }
            showToast(`Order ${createdOrder.id} placed successfully!`);
            window.location.assign("customer.html");
        }

        function getCustomerOrders() {
            return currentUser && currentUser.role === "Customer"
                ? orders.filter(order => order.userId === currentUser.id)
                : [];
        }

        function hasReviewedOrderItem(orderId, productId) {
            return reviews.some(review =>
                review.userId === currentUser?.id &&
                review.orderId === orderId &&
                review.productId === productId
            );
        }

        function formatOrderDateTime(value) {
            if (!value) {
                return "";
            }
            const date = new Date(value);
            return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
        }

        function getCustomerOrderStatusDetails(status) {
            const statuses = {
                Pending: {
                    label: "Preparing",
                    description: "The vendor is preparing your order.",
                    badgeClass: "bg-amber-100 text-amber-700"
                },
                Packed: {
                    label: "Packed · Ready for rider pickup",
                    description: "Your order is packed and waiting for a rider.",
                    badgeClass: "bg-blue-100 text-blue-700"
                },
                "Out for Delivery": {
                    label: "Out for delivery",
                    description: "A rider is bringing your order to you.",
                    badgeClass: "bg-emerald-100 text-emerald-700"
                },
                "Unsuccessful Delivery": {
                    label: "Delivery unsuccessful · Return required",
                    description: "Your delivery could not be completed because you were unavailable. The rider must return the order to the seller.",
                    badgeClass: "bg-rose-100 text-rose-700"
                }
            };
            return statuses[status] || {
                label: "Status updated",
                description: "Your order status has been updated.",
                badgeClass: "bg-slate-100 text-slate-700"
            };
        }

        function getDeliveryFailureNotification(role, order) {
            if (role === "Customer") {
                return "Delivery unsuccessful: you were unavailable to receive your order. The rider must return it to the seller.";
            }
            if (role === "Vendor") {
                return `Delivery unsuccessful for ${order.id}: the customer was unavailable. The rider must return the products to your stall.`;
            }
            return `Delivery unsuccessful for ${order.id}: the customer was unavailable. Return the products to the seller.`;
        }

        function escapeHTML(value) {
            return String(value ?? "").replace(/[&<>"']/g, character => ({
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#39;"
            })[character]);
        }

        function notifyNewDeliveryFailures(previousOrders) {
            if (!currentUser) {
                return;
            }
            const previousFailedIds = new Set(previousOrders
                .filter(order => order.orderStatus === "Unsuccessful Delivery")
                .map(order => order.databaseId));
            orders
                .filter(order => order.orderStatus === "Unsuccessful Delivery" &&
                    !previousFailedIds.has(order.databaseId))
                .forEach(order => showToast(getDeliveryFailureNotification(currentUser.role, order), "error"));
        }

        function getCustomerNonReceiptNotification(role, order) {
            if (role === "Vendor") {
                return `Customer reports they did not receive order ${order.id}, although it was marked ${order.orderStatus}.`;
            }
            return `Customer reports they did not receive order ${order.id}, although it was marked ${order.orderStatus}. Please follow up with the customer and vendor.`;
        }

        function notifyNewCustomerNonReceiptReports(previousOrders) {
            if (!currentUser || !["Vendor", "Rider"].includes(currentUser.role)) {
                return;
            }
            const previouslyReportedOrderIds = new Set(previousOrders
                .filter(order => order.unsuccessfulDeliveryReport)
                .map(order => order.databaseId));
            orders
                .filter(order => order.unsuccessfulDeliveryReport &&
                    !previouslyReportedOrderIds.has(order.databaseId))
                .forEach(order => showToast(getCustomerNonReceiptNotification(currentUser.role, order), "error"));
        }

        function notifyNewProductReturnRequests(previousOrders) {
            if (!currentUser || currentUser.role !== "Vendor") {
                return;
            }
            const previouslyPendingReturns = new Set(previousOrders.flatMap(order =>
                getOrderItemsForCurrentVendorBusiness(order)
                    .filter(item => item.returnRequest?.status === "Pending Vendor Approval")
                    .map(item => `${order.databaseId}:${item.productId}`)
            ));
            orders.forEach(order => {
                getOrderItemsForCurrentVendorBusiness(order)
                    .filter(item => item.returnRequest?.status === "Pending Vendor Approval" &&
                        !previouslyPendingReturns.has(`${order.databaseId}:${item.productId}`))
                    .forEach(item => showToast(
                        `Customer requested a return for ${item.name} in order ${order.id}. Review the photo proof.`,
                        "error"
                    ));
            });
        }

        function renderCustomerOrderLists() {
            if (!document.getElementById("customerIncomingOrdersList") ||
                !document.getElementById("customerReviewableOrdersList")) {
                return;
            }
            const myOrders = getCustomerOrders();
            const incomingOrders = myOrders.filter(order => order.orderStatus !== "Delivered");
            const incomingList = document.getElementById("customerIncomingOrdersList");
            incomingList.innerHTML = incomingOrders.length
                ? incomingOrders.map(order => {
                    const status = getCustomerOrderStatusDetails(order.orderStatus);
                    const pickupAt = formatOrderDateTime(order.pickupAt);
                    const estimatedDeliveryAt = formatOrderDateTime(order.estimatedDeliveryAt);
                    return `
                    <div class="p-3 bg-slate-50 rounded-xl border border-slate-100 text-xs">
                        <div class="flex flex-wrap justify-between items-center gap-2 font-bold text-slate-700">
                            <span>${order.id}</span>
                            <span class="px-2 py-1 rounded-full ${status.badgeClass}">${status.label}</span>
                        </div>
                        <p class="text-slate-400 mt-1">${order.items.length} items • ₱${order.totalAmount.toFixed(2)}</p>
                        <p class="text-slate-600 mt-2">${status.description}</p>
                        ${pickupAt ? `<p class="text-slate-600 mt-2">Rider pickup: ${pickupAt}</p>` : ""}
                        ${estimatedDeliveryAt ? `<p class="font-semibold text-emerald-700 mt-1">Estimated delivery: ${estimatedDeliveryAt}</p>` : ""}
                        ${["Out for Delivery", "Unsuccessful Delivery"].includes(order.orderStatus)
                            ? order.unsuccessfulDeliveryReport
                                ? `<p class="mt-3 font-semibold text-emerald-700">Your rider report has been submitted.</p>`
                                : `<button type="button" onclick="reportUnsuccessfulDelivery('${order.databaseId}')"
                                    class="mt-3 rounded-lg bg-rose-600 px-3 py-2 font-bold text-white hover:bg-rose-700">
                                    <i class="fa-solid fa-flag mr-1"></i> Report rider for unsuccessful delivery
                                </button>`
                            : ""}
                    </div>
                `;
                }).join("")
                : `<p class="text-xs text-slate-400">No incoming orders.</p>`;

            const deliveredOrders = myOrders.filter(order => order.orderStatus === "Delivered");
            const returnableItems = deliveredOrders
                .flatMap(order => order.items.map(item => ({ order, item })));
            const productReturnCards = returnableItems.map(({ order, item }) => {
                const request = item.returnRequest;
                const returnProofId = `${order.databaseId}-${item.productId}`;
                if (request) {
                    const proofImage = /^data:image\/(?:jpeg|png|webp);base64,/.test(request.proofImageData || "")
                        ? `<img src="${request.proofImageData}" alt="Photo proof for return request"
                            class="mt-2 h-24 w-24 rounded-lg border border-slate-200 object-cover">`
                        : "";
                    const replaceProofControls = request.status === "Pending Vendor Approval"
                        ? `<label for="returnProof-${returnProofId}" class="mt-2 block font-semibold text-slate-700">Replace return photo proof</label>
                            <input id="returnProof-${returnProofId}" data-order-id="${order.databaseId}" data-product-id="${item.productId}"
                                type="file" accept="image/jpeg,image/png,image/webp" capture="environment"
                                onchange="handleCustomerReturnProofSelection(this)"
                                class="block w-full text-xs text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-rose-50 file:px-3 file:py-2 file:font-bold file:text-rose-700">
                            <div id="returnProofPreview-${returnProofId}"></div>
                            <p id="returnProofStatus-${returnProofId}" aria-live="polite" class="text-xs text-slate-500">Choose a replacement JPG, PNG, or WEBP photo up to 1 MB.</p>
                            <button type="button" onclick="replaceCustomerReturnProof('${order.databaseId}', '${item.productId}')"
                                class="mt-2 rounded-lg bg-rose-600 px-3 py-2 font-bold text-white hover:bg-rose-700">
                                Save replacement photo
                            </button>`
                        : "";
                    const statusMessage = request.status === "Approved"
                        ? `Approved. Return this product directly to ${escapeHTML(item.vendorName)}.`
                        : request.status === "Declined"
                            ? "The vendor declined this return request."
                            : "Waiting for vendor approval. Please do not return the product yet.";
                    return `
                        <div class="p-3 rounded-xl border border-slate-200 bg-white text-xs">
                            <p class="font-bold text-slate-700">${escapeHTML(item.name)} • Order ${escapeHTML(order.id)}</p>
                            <p class="mt-1 text-slate-600">${escapeHTML(statusMessage)}</p>
                            <p class="mt-1 text-slate-500">Return reason: ${escapeHTML(request.reason)}</p>
                            ${proofImage}
                            ${replaceProofControls}
                        </div>
                    `;
                }

                return `
                    <div class="p-3 rounded-xl border border-slate-200 bg-white text-xs space-y-2">
                        <p class="font-bold text-slate-700">${escapeHTML(item.name)} • Order ${escapeHTML(order.id)}</p>
                        <p class="text-slate-600">Return to ${escapeHTML(item.vendorName)} after vendor approval.</p>
                        <label for="returnProof-${returnProofId}" class="block font-semibold text-slate-700">Photo proof of product (required)</label>
                        <input id="returnProof-${returnProofId}" data-order-id="${order.databaseId}" data-product-id="${item.productId}"
                            type="file" accept="image/jpeg,image/png,image/webp" capture="environment"
                            onchange="handleCustomerReturnProofSelection(this)"
                            class="block w-full text-xs text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-rose-50 file:px-3 file:py-2 file:font-bold file:text-rose-700">
                        <div id="returnProofPreview-${returnProofId}"></div>
                        <p id="returnProofStatus-${returnProofId}" aria-live="polite" class="text-xs text-slate-500">Choose a JPG, PNG, or WEBP photo up to 1 MB.</p>
                        <label for="returnReason-${returnProofId}" class="block font-semibold text-slate-700">Reason for return</label>
                        <textarea id="returnReason-${returnProofId}" maxlength="1000" rows="2"
                            class="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                            placeholder="Describe why you want to return this product."></textarea>
                        <button type="button" onclick="submitCustomerReturnRequest('${order.databaseId}', '${item.productId}')"
                            class="rounded-lg bg-rose-600 px-3 py-2 font-bold text-white hover:bg-rose-700">
                            Request vendor approval
                        </button>
                    </div>
                `;
            }).join("");
            const reviewableDeliveredOrders = deliveredOrders.slice().sort((a, b) =>
                new Date(b.deliveryConfirmedAt || b.timestamp || 0) -
                new Date(a.deliveryConfirmedAt || a.timestamp || 0)
            );
            const orderReviewCards = reviewableDeliveredOrders.map(order => {
                const storeGroups = new Map();
                (order.items || []).forEach(item => {
                    const businessId = item.businessId || `vendor:${item.vendorId}`;
                    if (!storeGroups.has(businessId)) {
                        storeGroups.set(businessId, {
                            businessId,
                            storeName: item.vendorName || "Store"
                        });
                    }
                });
                const storeCards = Array.from(storeGroups.values()).map((store, index) => {
                    const review = (order.storeReviews || []).find(item => item.businessId === store.businessId);
                    const ratingPrefix = `store-${order.databaseId}-${index}`;
                    return `
                        <article class="rounded-xl border border-slate-200 bg-white p-3">
                            <h5 class="font-bold text-slate-800">${escapeHTML(store.storeName)}</h5>
                            ${review
                                ? `<p role="status" class="mt-2 text-sm font-semibold text-emerald-700">Your store rating: ${review.rating}/5${review.comment ? ` — ${escapeHTML(review.comment)}` : ""}</p>`
                                : `<form class="mt-2 space-y-2" data-business-id="${escapeHTML(store.businessId)}"
                                    onsubmit="submitStoreReview(event, '${order.databaseId}', ${index})">
                                    ${renderOrderRatingStars(ratingPrefix, `Rate ${store.storeName}`)}
                                    <label for="${ratingPrefix}-comment" class="block text-xs font-semibold text-slate-700">Comment (optional)</label>
                                    <textarea id="${ratingPrefix}-comment" maxlength="1000" rows="2"
                                        class="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                                        placeholder="Share feedback about this store."></textarea>
                                    <button type="submit" class="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700">
                                        Submit store rating
                                    </button>
                                </form>`}
                        </article>
                    `;
                }).join("");
                const riderReview = order.courierId
                    ? order.courierReview
                        ? `<p role="status" class="mt-2 text-sm font-semibold text-emerald-700">Your rider rating: ${order.courierReview.rating}/5${order.courierReview.comment ? ` — ${escapeHTML(order.courierReview.comment)}` : ""}</p>`
                        : `<form class="mt-2 space-y-2" onsubmit="submitCourierReview(event, '${order.databaseId}')">
                            ${renderOrderRatingStars(`rider-${order.databaseId}`, `Rate rider ${order.courierName || ""}`)}
                            <label for="rider-${order.databaseId}-comment" class="block text-xs font-semibold text-slate-700">Comment (optional)</label>
                            <textarea id="rider-${order.databaseId}-comment" maxlength="1000" rows="2"
                                class="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                                placeholder="Share feedback about the delivery."></textarea>
                            <button type="submit" class="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700">
                                Submit rider rating
                            </button>
                        </form>`
                    : `<p class="mt-2 text-sm text-slate-500">There is no assigned rider to review for this order.</p>`;
                const unreviewedProducts = (order.items || []).filter(item =>
                    item.productId && !hasReviewedOrderItem(order.id, item.productId)
                );
                const productReviewLinks = unreviewedProducts.length
                    ? `<ul class="mt-2 space-y-2">${unreviewedProducts.map(item => `
                        <li class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white p-2">
                            <span class="text-sm text-slate-700">${escapeHTML(item.name)}</span>
                            <button type="button" onclick="selectReviewItem('${order.id}', '${item.productId}')"
                                class="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-600">
                                Review product
                            </button>
                        </li>
                    `).join("")}</ul>`
                    : `<p class="mt-2 text-sm text-slate-500">All products in this order have been reviewed.</p>`;
                const deliveryIssueAction = order.courierId
                    ? order.unsuccessfulDeliveryReport
                        ? `<p role="status" class="mt-2 text-sm font-semibold text-emerald-700">Your delivery report has been submitted.</p>`
                        : `<button type="button" onclick="reportUnsuccessfulDelivery('${order.databaseId}')"
                            class="mt-2 rounded-lg bg-rose-600 px-3 py-2 text-xs font-bold text-white hover:bg-rose-700">
                            <i class="fa-solid fa-flag mr-1"></i> Report a delivery issue
                        </button>`
                    : `<p class="mt-2 text-sm text-slate-500">No rider is assigned to this order.</p>`;
                return `
                    <details class="rounded-xl border border-emerald-200 bg-white">
                        <summary class="cursor-pointer list-none rounded-xl p-4 hover:bg-emerald-50">
                            <div class="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                    <p class="font-extrabold text-emerald-800">Order ${escapeHTML(order.id)}</p>
                                    <p class="mt-1 text-xs text-slate-500">${order.items.length} items · ${storeGroups.size} ${storeGroups.size === 1 ? "store" : "stores"} · Delivered</p>
                                </div>
                                <span class="text-xs font-bold text-emerald-700">Tap to review store and rider <i class="fa-solid fa-chevron-down ml-1"></i></span>
                            </div>
                        </summary>
                        <div class="space-y-4 border-t border-slate-100 p-4">
                            <section class="space-y-2">
                                <h4 class="text-sm font-extrabold text-slate-800"><i class="fa-solid fa-store mr-1 text-emerald-600"></i> Store review <span class="font-normal text-slate-500">(optional)</span></h4>
                                ${storeCards || `<p class="text-sm text-slate-500">No store information is available for this order.</p>`}
                            </section>
                            <section class="rounded-xl border border-amber-100 bg-amber-50 p-3">
                                <h4 class="text-sm font-extrabold text-slate-800"><i class="fa-solid fa-motorcycle mr-1 text-amber-600"></i> Rider review <span class="font-normal text-slate-500">(optional)</span></h4>
                                <p class="mt-1 text-xs text-slate-600">Rider: ${escapeHTML(order.courierName || "Not assigned")}</p>
                                ${riderReview}
                            </section>
                            <section class="rounded-xl border border-slate-200 bg-slate-50 p-3">
                                <h4 class="text-sm font-extrabold text-slate-800"><i class="fa-solid fa-box-open mr-1 text-blue-600"></i> Product reviews <span class="font-normal text-slate-500">(optional)</span></h4>
                                ${productReviewLinks}
                            </section>
                            <section class="rounded-xl border border-rose-100 bg-rose-50 p-3">
                                <h4 class="text-sm font-extrabold text-slate-800"><i class="fa-solid fa-flag mr-1 text-rose-600"></i> Delivery issue</h4>
                                ${deliveryIssueAction}
                            </section>
                        </div>
                    </details>
                `;
            }).join("");
            const reviewableList = document.getElementById("customerReviewableOrdersList");
            reviewableList.innerHTML = `
                <section class="space-y-2">
                    <h4 class="text-xs font-bold uppercase tracking-wide text-emerald-700">Delivered orders</h4>
                    ${orderReviewCards || `<p class="text-xs text-slate-400">Delivered orders ready to review will appear here.</p>`}
                </section>
                ${productReturnCards ? `
                    <section class="space-y-2">
                        <h4 class="text-xs font-bold uppercase tracking-wide text-rose-700">Request a product return</h4>
                        ${productReturnCards}
                    </section>
                ` : ""}
            `;

            const completedList = document.getElementById("customerCompletedOrdersList");
            if (completedList) {
                const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, character => ({
                    "&": "&amp;",
                    "<": "&lt;",
                    ">": "&gt;",
                    '"': "&quot;",
                    "'": "&#39;"
                })[character]);
                const completedOrders = myOrders
                    .filter(order => order.orderStatus === "Delivered")
                    .slice()
                    .sort((a, b) => new Date(b.deliveryConfirmedAt || 0) - new Date(a.deliveryConfirmedAt || 0));
                completedList.innerHTML = completedOrders.length
                    ? completedOrders.map(order => {
                        const confirmedAt = order.deliveryConfirmedAt
                            ? new Date(order.deliveryConfirmedAt).toLocaleString()
                            : "Confirmation time unavailable";
                        const pickupAt = formatOrderDateTime(order.pickupAt);
                        const estimatedDeliveryAt = formatOrderDateTime(order.estimatedDeliveryAt);
                        const items = (order.items || []).map(item =>
                            `<li>${escapeHTML(item.name)} × ${formatQuantity(Number(item.quantity) || 0)} ${getStockUnitLabel(item.stockUnit)}</li>`
                        ).join("");
                        const photos = (Array.isArray(order.deliveryProof) ? order.deliveryProof : [])
                            .filter(photo => /^data:image\/(?:jpeg|png|webp);base64,/.test(photo.imageData || ""))
                            .map((photo, index) => `
                                <a href="${photo.imageData}" target="_blank" rel="noopener noreferrer"
                                    aria-label="Open delivery photo ${index + 1} for order ${escapeHTML(order.id)}">
                                    <img src="${photo.imageData}" alt="Delivery proof ${index + 1}"
                                        class="h-24 w-24 rounded-lg border border-slate-200 object-cover">
                                </a>
                            `).join("");
                        return `
                            <details class="rounded-xl border border-emerald-200 bg-white p-4">
                                <summary class="cursor-pointer list-none">
                                    <div class="flex items-start justify-between gap-3">
                                        <div>
                                            <p class="font-extrabold text-emerald-700">Order ${escapeHTML(order.id)}</p>
                                            <p class="mt-1 text-xs text-slate-500">Delivered ${escapeHTML(confirmedAt)}</p>
                                        </div>
                                        <span class="shrink-0 rounded-full bg-emerald-100 px-2 py-1 text-xs font-bold text-emerald-700">Delivered · View details</span>
                                    </div>
                                </summary>
                                <div class="mt-4 space-y-3 border-t border-slate-100 pt-4 text-sm">
                                    <p><span class="font-semibold">Address:</span> ${escapeHTML(order.address)}</p>
                                    ${pickupAt ? `<p><span class="font-semibold">Rider pickup:</span> ${escapeHTML(pickupAt)}</p>` : ""}
                                    ${estimatedDeliveryAt ? `<p><span class="font-semibold">Estimated delivery:</span> ${escapeHTML(estimatedDeliveryAt)}</p>` : ""}
                                    <p><span class="font-semibold">Payment:</span> ${escapeHTML(order.paymentMethod)}</p>
                                    <p><span class="font-semibold">Total:</span> ₱${(Number(order.totalAmount) || 0).toFixed(2)}</p>
                                    ${items ? `<div><p class="font-semibold">Items:</p><ul class="mt-1 list-inside list-disc text-slate-600">${items}</ul></div>` : ""}
                                    ${photos ? `<div><p class="font-semibold">Delivery photos (click to open):</p><div class="mt-2 flex flex-wrap gap-2">${photos}</div></div>` : `<p class="text-xs text-slate-500">No delivery photos are available for this order.</p>`}
                                </div>
                            </details>
                        `;
                    }).join("")
                    : `<p class="text-xs text-slate-400">You don't have any completed orders yet.</p>`;
            }
        }

        function renderOrderRatingStars(idPrefix, label) {
            return `
                <fieldset>
                    <legend class="block text-xs font-semibold text-slate-700">${escapeHTML(label)}</legend>
                    <input id="${idPrefix}-rating" type="hidden" value="">
                    <div id="${idPrefix}-stars" role="group" aria-label="${escapeHTML(label)}: choose 1 to 5 stars" class="mt-1 flex gap-1">
                        ${[1, 2, 3, 4, 5].map(rating => `
                            <button type="button" data-rating="${rating}" aria-label="${rating} star" aria-pressed="false"
                                onclick="selectOrderRating('${idPrefix}-rating', '${idPrefix}-stars', '${idPrefix}-status', ${rating})"
                                class="rounded-lg p-2 text-3xl text-slate-300 transition hover:text-amber-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-500">
                                <i class="fa-solid fa-star" aria-hidden="true"></i>
                            </button>
                        `).join("")}
                    </div>
                    <p id="${idPrefix}-status" aria-live="polite" class="text-xs text-slate-500">Choose 1 to 5 stars.</p>
                </fieldset>
            `;
        }

        function selectOrderRating(ratingInputId, ratingStarsId, ratingStatusId, rating) {
            if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
                return;
            }
            const ratingInput = document.getElementById(ratingInputId);
            const stars = document.getElementById(ratingStarsId);
            const status = document.getElementById(ratingStatusId);
            if (!ratingInput || !stars || !status) {
                return;
            }

            ratingInput.value = String(rating);
            stars.querySelectorAll("button[data-rating]").forEach(button => {
                const starRating = Number(button.dataset.rating);
                button.setAttribute("aria-pressed", String(starRating === rating));
                button.classList.toggle("text-amber-400", starRating <= rating);
                button.classList.toggle("text-slate-300", starRating > rating);
            });
            status.textContent = `${rating} out of 5 stars selected.`;
        }

        function getOrderReviewRating(idPrefix) {
            const ratingValue = document.getElementById(`${idPrefix}-rating`)?.value || "";
            const rating = Number(ratingValue);
            return ratingValue && Number.isInteger(rating) && rating >= 1 && rating <= 5
                ? rating
                : null;
        }

        async function submitStoreReview(event, orderDatabaseId, storeIndex) {
            event.preventDefault();
            if (!currentUser || currentUser.role !== "Customer") {
                showToast("Log in as a customer to review a store.", "error");
                return;
            }
            const form = event.currentTarget;
            const businessId = form.dataset.businessId;
            const ratingPrefix = `store-${orderDatabaseId}-${storeIndex}`;
            const rating = getOrderReviewRating(ratingPrefix);
            const comment = document.getElementById(`${ratingPrefix}-comment`).value.trim();
            const submitButton = form.querySelector('button[type="submit"]');
            if (!rating) {
                showToast("Choose a star rating from 1 to 5 before submitting.", "error");
                document.querySelector(`#${ratingPrefix}-stars button`)?.focus();
                return;
            }

            submitButton.disabled = true;
            try {
                const result = await apiRequest(`/api/orders/${encodeURIComponent(orderDatabaseId)}/store-review`, {
                    method: "POST",
                    body: JSON.stringify({ businessId, rating, comment })
                });
                if (!result.order?.databaseId ||
                    !result.order.storeReviews?.some(review => review.businessId === businessId)) {
                    throw new Error("The server did not confirm that your store rating was saved.");
                }
                orders = orders.map(order =>
                    order.databaseId === result.order.databaseId ? result.order : order
                );
                renderCustomerOrderLists();
                showToast("Thank you! Your store rating was submitted.");
            } catch (error) {
                console.error("Could not submit store review.", error);
                showToast(error.message || "Could not submit your store rating.", "error");
                submitButton.disabled = false;
            }
        }

        async function submitCourierReview(event, orderDatabaseId) {
            event.preventDefault();
            if (!currentUser || currentUser.role !== "Customer") {
                showToast("Log in as a customer to review a rider.", "error");
                return;
            }
            const form = event.currentTarget;
            const ratingPrefix = `rider-${orderDatabaseId}`;
            const rating = getOrderReviewRating(ratingPrefix);
            const comment = document.getElementById(`${ratingPrefix}-comment`).value.trim();
            const submitButton = form.querySelector('button[type="submit"]');
            if (!rating) {
                showToast("Choose a star rating from 1 to 5 before submitting.", "error");
                document.querySelector(`#${ratingPrefix}-stars button`)?.focus();
                return;
            }
            submitButton.disabled = true;
            try {
                const result = await apiRequest(`/api/orders/${encodeURIComponent(orderDatabaseId)}/rider-review`, {
                    method: "POST",
                    body: JSON.stringify({ rating, comment })
                });
                if (!result.order?.databaseId || !result.order.courierReview) {
                    throw new Error("The server did not confirm that your rider rating was saved.");
                }
                orders = orders.map(order =>
                    order.databaseId === result.order.databaseId ? result.order : order
                );
                renderCustomerOrderLists();
                showToast("Thank you! Your rider rating was submitted.");
            } catch (error) {
                console.error("Could not submit rider review.", error);
                showToast(error.message || "Could not submit your rider review.", "error");
                submitButton.disabled = false;
            }
        }

        async function reportUnsuccessfulDelivery(orderId) {
            const reason = window.prompt("Please describe the delivery issue (5 to 1000 characters). For example, the rider marked it delivered but you did not receive the product.");
            if (reason === null) {
                return;
            }
            if (reason.trim().length < 5 || reason.trim().length > 1000) {
                showToast("Please provide a report reason between 5 and 1000 characters.", "error");
                return;
            }

            try {
                const result = await apiRequest(`/api/orders/${encodeURIComponent(orderId)}/report-unsuccessful-delivery`, {
                    method: "POST",
                    body: JSON.stringify({ reason: reason.trim() })
                });
                orders = orders.map(order =>
                    order.databaseId === result.order.databaseId ? result.order : order
                );
                renderCustomerOrderLists();
                showToast("Your delivery report has been submitted.");
            } catch (error) {
                console.error("Could not submit unsuccessful delivery report.", error);
                showToast(error.message || "Could not submit your delivery report.", "error");
            }
        }

        async function handleCustomerReturnProofSelection(input) {
            const photo = input.files?.[0];
            const orderId = input.dataset.orderId;
            const productId = input.dataset.productId;
            const proofKey = `${orderId}:${productId}`;
            const returnProofId = `${orderId}-${productId}`;
            const preview = document.getElementById(`returnProofPreview-${returnProofId}`);
            const status = document.getElementById(`returnProofStatus-${returnProofId}`);
            customerReturnProofFiles.delete(proofKey);
            preview?.replaceChildren();

            if (!photo) {
                if (status) {
                    status.textContent = "Choose a JPG, PNG, or WEBP photo up to 1 MB.";
                }
                return;
            }
            if (!["image/jpeg", "image/png", "image/webp"].includes(photo.type) || photo.size > 1024 * 1024) {
                input.value = "";
                if (status) {
                    status.textContent = "Choose a valid JPG, PNG, or WEBP photo up to 1 MB.";
                }
                showToast("Choose a JPG, PNG, or WEBP product photo up to 1 MB.", "error");
                return;
            }

            if (status) {
                status.textContent = "Loading photo preview...";
            }
            try {
                const imageData = await new Promise((resolve, reject) => {
                    const reader = new FileReader();
                    reader.addEventListener("load", () => {
                        if (typeof reader.result === "string") {
                            resolve(reader.result);
                        } else {
                            reject(new Error("Could not read the selected return photo."));
                        }
                    });
                    reader.addEventListener("error", () => reject(new Error("Could not read the selected return photo.")));
                    reader.readAsDataURL(photo);
                });
                if (input.files?.[0] !== photo) {
                    return;
                }

                customerReturnProofFiles.set(proofKey, { file: photo, imageData });
                const image = document.createElement("img");
                image.src = imageData;
                image.alt = "Selected product return proof preview";
                image.className = "mt-2 h-24 w-24 rounded-lg border border-slate-200 object-cover";
                preview?.replaceChildren(image);
                if (status) {
                    status.textContent = "Photo proof ready.";
                }
            } catch (error) {
                console.error("Could not read the product return proof photo.", error);
                if (status) {
                    status.textContent = "Could not load this photo. Please choose another one.";
                }
                input.value = "";
                showToast(error.message || "Could not read the selected return photo.", "error");
            }
        }

        async function submitCustomerReturnRequest(orderDatabaseId, productId) {
            const order = getCustomerOrders().find(candidate =>
                candidate.databaseId === orderDatabaseId &&
                candidate.orderStatus === "Delivered"
            );
            const item = order?.items.find(candidate => candidate.productId === productId);
            if (!currentUser || currentUser.role !== "Customer" || !order || !item || item.returnRequest) {
                showToast("This delivered product is not available for a return request.", "error");
                return;
            }

            const proofKey = `${orderDatabaseId}:${productId}`;
            const returnProofId = `${orderDatabaseId}-${productId}`;
            const proof = customerReturnProofFiles.get(proofKey);
            const input = document.getElementById(`returnProof-${returnProofId}`);
            if (!proof || proof.file !== input?.files?.[0]) {
                showToast("Choose a product photo as return proof before submitting.", "error");
                return;
            }
            const reason = document.getElementById(`returnReason-${returnProofId}`)?.value.trim() || "";
            if (reason.length < 5 || reason.length > 1000) {
                showToast("Please provide a return reason between 5 and 1000 characters.", "error");
                return;
            }
            if (!window.confirm("The vendor must approve this request first. After approval, you must return the product directly to the vendor. Submit the request?")) {
                return;
            }

            try {
                const result = await apiRequest(
                    `/api/orders/${encodeURIComponent(orderDatabaseId)}/items/${encodeURIComponent(productId)}/return-request`,
                    {
                        method: "POST",
                        body: JSON.stringify({
                            reason,
                            proofImageData: proof.imageData
                        })
                    }
                );
                if (!result.order?.databaseId) {
                    throw new Error("The server did not confirm the return request.");
                }
                orders = orders.map(candidate =>
                    candidate.databaseId === result.order.databaseId ? result.order : candidate
                );
                customerReturnProofFiles.delete(proofKey);
                renderAll();
                showToast(result.message || "Return request sent to the vendor for approval.");
            } catch (error) {
                console.error("Could not submit product return request.", error);
                showToast(error.message || "Could not submit the product return request.", "error");
            }
        }

        async function replaceCustomerReturnProof(orderDatabaseId, productId) {
            const order = getCustomerOrders().find(candidate =>
                candidate.databaseId === orderDatabaseId &&
                candidate.orderStatus === "Delivered"
            );
            const item = order?.items.find(candidate =>
                candidate.productId === productId &&
                candidate.returnRequest?.status === "Pending Vendor Approval"
            );
            if (!currentUser || currentUser.role !== "Customer" || !order || !item) {
                showToast("Only a pending return request for your delivered order can have its photo replaced.", "error");
                return;
            }

            const proofKey = `${orderDatabaseId}:${productId}`;
            const returnProofId = `${orderDatabaseId}-${productId}`;
            const proof = customerReturnProofFiles.get(proofKey);
            const input = document.getElementById(`returnProof-${returnProofId}`);
            if (!proof || proof.file !== input?.files?.[0]) {
                showToast("Choose a replacement return photo before saving.", "error");
                return;
            }

            try {
                const result = await apiRequest(
                    `/api/orders/${encodeURIComponent(orderDatabaseId)}/items/${encodeURIComponent(productId)}/return-request/proof`,
                    {
                        method: "PUT",
                        body: JSON.stringify({ proofImageData: proof.imageData })
                    }
                );
                if (!result.order?.databaseId) {
                    throw new Error("The server did not confirm the replacement return photo.");
                }
                orders = orders.map(candidate =>
                    candidate.databaseId === result.order.databaseId ? result.order : candidate
                );
                customerReturnProofFiles.delete(proofKey);
                renderAll();
                showToast(result.message || "Return proof photo replaced successfully.");
            } catch (error) {
                console.error("Could not replace the return request photo.", error);
                showToast(error.message || "Could not replace the return request photo.", "error");
            }
        }

        function selectReviewItem(orderId, productId) {
            sessionStorage.setItem("atudtaProductReturnUrl", window.location.href);
            window.location.assign(`reviews.html?product=${encodeURIComponent(productId)}&order=${encodeURIComponent(orderId)}`);
        }

        function returnFromProductDetails() {
            const returnUrl = sessionStorage.getItem("atudtaProductReturnUrl");
            sessionStorage.removeItem("atudtaProductReturnUrl");
            if (returnUrl) {
                try {
                    const destination = new URL(returnUrl, window.location.origin);
                    if (destination.origin === window.location.origin) {
                        window.location.assign(destination.href);
                        return;
                    }
                } catch (error) {
                    console.error("Could not return to the previous product page.", error);
                }
            }

            if (document.referrer && new URL(document.referrer).origin === window.location.origin) {
                window.history.back();
                return;
            }
            window.location.assign("products.html");
        }

        function openProductDetails(productId, preferredOrderId = "") {
            const product = products.find(item => item.id === productId);
            if (!product) {
                showToast("Product not found.", "error");
                return;
            }
            if (selectedProductId !== productId) {
                clearReviewImageSelection();
            }
            selectedProductId = productId;
            const imageContainer = document.getElementById("detailProductImage");
            imageContainer.replaceChildren();
            if (product.imageData) {
                const image = document.createElement("img");
                image.src = product.imageData;
                image.alt = product.name;
                image.className = "block h-auto w-full object-contain";
                imageContainer.appendChild(image);
            } else {
                imageContainer.textContent = product.category === "Fruits"
                    ? "🍎"
                    : product.img === "fish" ? "🐟"
                    : product.img === "pork" ? "🥩"
                    : product.img === "tomato" ? "🍅" : "🧄";
            }

            const vendor = users.find(user => user.id === product.vendorId);
            document.getElementById("detailProductCategory").textContent = product.category || "";
            document.getElementById("detailProductName").textContent = product.name;
            document.getElementById("detailProductStore").textContent =
                `Store: ${product.vendorName || vendor?.stallName || "AtudTA Market Vendor"}`;
            document.getElementById("detailProductPrice").textContent =
                `₱${product.price.toFixed(2)} / ${getStockUnitLabel(product.stockUnit)}`;
            const stock = getProductStock(product);
            document.getElementById("detailProductStock").textContent = stock === null
                ? "Stock quantity not set"
                : `${product.inStock && stock > 0 ? "Available" : "Out of stock"}: ${formatQuantity(stock)} ${getStockUnitLabel(product.stockUnit)}`;
            document.getElementById("productDetailsModal").classList.remove("hidden");
            renderProductReviews(preferredOrderId);
        }

        function closeProductDetails() {
            if (document.body.dataset.appPage === "reviews") {
                returnFromProductDetails();
                return;
            }
            document.getElementById("productDetailsModal").classList.add("hidden");
            selectedProductId = null;
        }

        // REVIEWS
        function clearReviewImageSelection() {
            selectedReviewImageData = "";
            const input = document.getElementById("reviewImageInput");
            if (input) {
                input.value = "";
            }
            document.getElementById("reviewImagePreview")?.replaceChildren();
            const status = document.getElementById("reviewImageStatus");
            if (status) {
                status.textContent = "JPG, PNG, or WEBP up to 1 MB.";
            }
        }

        async function handleReviewImageSelection(input) {
            const photo = input.files?.[0];
            const preview = document.getElementById("reviewImagePreview");
            const status = document.getElementById("reviewImageStatus");
            selectedReviewImageData = "";
            preview?.replaceChildren();

            if (!photo) {
                if (status) {
                    status.textContent = "JPG, PNG, or WEBP up to 1 MB.";
                }
                return;
            }
            if (!["image/jpeg", "image/png", "image/webp"].includes(photo.type) || photo.size > 1024 * 1024) {
                input.value = "";
                if (status) {
                    status.textContent = "Choose a JPG, PNG, or WEBP photo up to 1 MB.";
                }
                showToast("Choose a JPG, PNG, or WEBP photo up to 1 MB.", "error");
                return;
            }

            if (status) {
                status.textContent = "Loading photo preview...";
            }
            try {
                const imageData = await new Promise((resolve, reject) => {
                    const reader = new FileReader();
                    reader.addEventListener("load", () => {
                        if (typeof reader.result === "string") {
                            resolve(reader.result);
                        } else {
                            reject(new Error("The selected review photo could not be read."));
                        }
                    });
                    reader.addEventListener("error", () => reject(new Error("Could not read the selected review photo.")));
                    reader.readAsDataURL(photo);
                });
                if (input.files?.[0] !== photo) {
                    return;
                }
                selectedReviewImageData = imageData;
                if (preview) {
                    const image = document.createElement("img");
                    image.src = imageData;
                    image.alt = "Review photo preview";
                    image.className = "h-32 w-32 rounded-xl border border-slate-200 object-cover";
                    preview.replaceChildren(image);
                }
                if (status) {
                    status.textContent = "Photo preview ready.";
                }
            } catch (error) {
                input.value = "";
                selectedReviewImageData = "";
                if (status) {
                    status.textContent = "Could not load this photo. Please choose another one.";
                }
                console.error("Could not read review photo.", error);
                showToast(error.message || "Could not read the selected review photo.", "error");
            }
        }

        document.getElementById("addReviewForm")?.addEventListener("submit", async function(e) {
            e.preventDefault();
            if (!currentUser || currentUser.role !== "Customer") {
                showToast("Log in as a customer to submit a review.", "error");
                return;
            }

            const orderId = document.getElementById("reviewOrder").value;
            const productId = selectedProductId;
            const order = getCustomerOrders().find(customerOrder =>
                customerOrder.id === orderId && customerOrder.orderStatus === "Delivered"
            );
            const purchasedItem = order?.items.find(item => item.productId === productId);
            if (!order || !purchasedItem) {
                showToast("You can only review products from your delivered orders.", "error");
                renderReviews();
                return;
            }
            if (hasReviewedOrderItem(orderId, productId)) {
                showToast("You have already reviewed this product from that order.", "error");
                renderReviews();
                return;
            }

            const comments = document.getElementById("reviewComment").value.trim();
            if (!comments) {
                showToast("Write a comment before submitting your review.", "error");
                return;
            }
            const submissionError = document.getElementById("reviewSubmissionError");
            submissionError.textContent = "";
            submissionError.classList.add("hidden");
            const submitButton = document.getElementById("submitReviewButton");
            submitButton.disabled = true;
            try {
                const result = await apiRequest("/api/reviews/submit", {
                    method: "POST",
                    body: JSON.stringify({
                        orderID: order.databaseId,
                        productID: productId,
                        comments,
                        ...(selectedReviewImageData ? { imageData: selectedReviewImageData } : {})
                    })
                });
                if (!result.review?.id) {
                    throw new Error("The server did not confirm that your review was saved.");
                }
                reviews.unshift(result.review);
                this.reset();
                clearReviewImageSelection();
            } catch (error) {
                console.error("Could not save product review to MongoDB.", error);
                submissionError.textContent = error.message || "Could not save your review. Please try again.";
                submissionError.classList.remove("hidden");
                showToast(error.message || "Could not save your review.", "error");
                renderReviews();
                return;
            }
            openProductDetails(productId);
            renderReviews();
            showToast("Thank you! Your review was saved to MongoDB.");
        });

        document.getElementById("reviewOrder")?.addEventListener("change", renderReviewOptions);

        function renderProductReviews(preferredOrderId = "") {
            const product = products.find(item => item.id === selectedProductId);
            if (!product) {
                return;
            }

            const productReviews = reviews.filter(review => review.productId === product.id);
            const reviewList = document.getElementById("detailProductReviews");
            reviewList.replaceChildren();
            if (productReviews.length === 0) {
                const emptyMessage = document.createElement("p");
                emptyMessage.className = "text-sm text-slate-400";
                emptyMessage.textContent = "No reviews for this product yet.";
                reviewList.appendChild(emptyMessage);
            } else {
                productReviews.forEach(review => {
                    const card = document.createElement("article");
                    card.className = "p-3 bg-slate-50 rounded-xl";
                    const heading = document.createElement("div");
                    heading.className = "flex justify-between gap-3 text-sm";
                    const author = document.createElement("strong");
                    author.className = "text-slate-700";
                    author.textContent = review.author || "Customer";
                    heading.append(author);
                    if (currentUser?.role === "Customer" && String(review.userId) === String(currentUser.id)) {
                        const deleteButton = document.createElement("button");
                        deleteButton.type = "button";
                        deleteButton.className = "text-xs font-semibold text-rose-600 hover:text-rose-800";
                        deleteButton.textContent = "Delete";
                        deleteButton.addEventListener("click", () => deleteReview(review));
                        heading.appendChild(deleteButton);
                    }
                    const comment = document.createElement("p");
                    comment.className = "mt-2 text-sm text-slate-600 whitespace-pre-wrap";
                    comment.textContent = review.comment || "";
                    const date = document.createElement("p");
                    date.className = "mt-1 text-xs text-slate-400";
                    date.textContent = review.date || "";
                    card.append(heading, comment);
                    appendReviewPhoto(card, review, product.name);
                    card.appendChild(date);
                    reviewList.appendChild(card);
                });
            }

            const reviewForm = document.getElementById("addReviewForm");
            const orderSelect = document.getElementById("reviewOrder");
            const eligibleOrders = getCustomerOrders().filter(order =>
                order.orderStatus === "Delivered" &&
                order.items.some(item =>
                    item.productId === product.id &&
                    !hasReviewedOrderItem(order.id, product.id)
                )
            );
            reviewForm.classList.toggle("hidden", eligibleOrders.length === 0);

            orderSelect.replaceChildren();
            const placeholder = document.createElement("option");
            placeholder.value = "";
            placeholder.textContent = eligibleOrders.length
                ? "Choose your delivered order..."
                : "No eligible delivered order";
            orderSelect.appendChild(placeholder);
            eligibleOrders.forEach(order => {
                const option = document.createElement("option");
                option.value = order.id;
                option.textContent = `Order ${order.id}`;
                orderSelect.appendChild(option);
            });
            orderSelect.value = eligibleOrders.some(order => order.id === preferredOrderId)
                ? preferredOrderId
                : eligibleOrders[0]?.id || "";
            document.getElementById("submitReviewButton").disabled = eligibleOrders.length === 0;
            document.getElementById("reviewEligibilityMessage").textContent = eligibleOrders.length
                ? "Reviews are available only for this product in your delivered order."
                : "";
        }

        function appendReviewPhoto(card, review, productName) {
            if (!/^data:image\/(?:jpeg|png|webp);base64,/.test(review.imageData || "")) {
                return;
            }
            const image = document.createElement("img");
            image.src = review.imageData;
            image.alt = `Customer photo of ${productName}`;
            image.className = "mt-2 h-40 w-40 rounded-xl border border-slate-200 object-cover";
            card.appendChild(image);
        }

        async function deleteReview(review) {
            if (!window.confirm("Delete your review? It will be removed from view but kept in the database.")) {
                return;
            }

            try {
                await apiRequest(`/api/reviews/${encodeURIComponent(review.id)}`, { method: "DELETE" });
                reviews = reviews.filter(item => item.id !== review.id);
                renderReviews();
                showToast("Review deleted. Its record remains in the database.");
            } catch (error) {
                console.error("Could not delete review.", error);
                showToast(error.message || "Could not delete your review.", "error");
            }
        }

        function renderReviewOptions() {
            const orderSelect = document.getElementById("reviewOrder");
            const selectedOrderId = orderSelect.value;
            const productId = selectedProductId;
            const eligibleOrders = getCustomerOrders().filter(order =>
                order.orderStatus === "Delivered" &&
                order.items.some(item =>
                    item.productId === productId &&
                    !hasReviewedOrderItem(order.id, productId)
                )
            );

            const validSelectedOrder = eligibleOrders.some(order => order.id === selectedOrderId);
            document.getElementById("submitReviewButton").disabled = !validSelectedOrder;
        }

        function renderReviews() {
            renderCustomerOrderLists();
            renderMyReviewsPanel();
            if (selectedProductId && document.getElementById("detailProductReviews")) {
                renderProductReviews(document.getElementById("reviewOrder")?.value || "");
            }
        }

        function renderMyReviewsPanel() {
            const reviewList = document.getElementById("customerMyReviewsList");
            if (!reviewList || !currentUser) {
                return;
            }

            reviewList.replaceChildren();
            const myReviews = reviews.filter(review => String(review.userId) === String(currentUser.id));
            if (myReviews.length === 0) {
                const emptyMessage = document.createElement("p");
                emptyMessage.className = "text-sm text-slate-500";
                emptyMessage.textContent = "You haven't reviewed any products yet.";
                reviewList.appendChild(emptyMessage);
                return;
            }

            myReviews.forEach(review => {
                const card = document.createElement("article");
                card.className = "rounded-xl border border-slate-200 bg-white p-3";
                const heading = document.createElement("div");
                heading.className = "flex items-start justify-between gap-3";
                const productName = document.createElement("strong");
                productName.className = "text-sm text-slate-800";
                productName.textContent = review.target || "Product";
                const deleteButton = document.createElement("button");
                deleteButton.type = "button";
                deleteButton.className = "shrink-0 text-xs font-semibold text-rose-600 hover:text-rose-800";
                deleteButton.textContent = "Delete review";
                deleteButton.addEventListener("click", () => deleteReview(review));
                const replacePhotoButton = document.createElement("button");
                replacePhotoButton.type = "button";
                replacePhotoButton.className = "shrink-0 text-xs font-semibold text-sage-700 hover:text-sage-900";
                replacePhotoButton.textContent = review.imageData ? "Replace photo" : "Add photo";
                const photoInput = document.createElement("input");
                photoInput.type = "file";
                photoInput.accept = "image/jpeg,image/png,image/webp";
                photoInput.className = "hidden";
                replacePhotoButton.addEventListener("click", () => photoInput.click());
                photoInput.addEventListener("change", () => replaceReviewPhoto(review.id, photoInput));
                const actions = document.createElement("div");
                actions.className = "flex shrink-0 items-center gap-3";
                actions.append(replacePhotoButton, deleteButton);
                heading.append(productName, actions);
                card.appendChild(photoInput);

                const comment = document.createElement("p");
                comment.className = "mt-2 text-sm text-slate-600 whitespace-pre-wrap";
                comment.textContent = review.comment || "";
                const date = document.createElement("p");
                date.className = "mt-1 text-xs text-slate-400";
                date.textContent = review.date || "";
                card.append(heading, comment);
                appendReviewPhoto(card, review, review.target || "product");
                card.appendChild(date);
                reviewList.appendChild(card);
            });
        }

        async function replaceReviewPhoto(reviewId, input) {
            const review = reviews.find(item =>
                item.id === reviewId &&
                String(item.userId) === String(currentUser?.id)
            );
            const photo = input.files?.[0];
            if (!review || !photo) {
                return;
            }
            if (!["image/jpeg", "image/png", "image/webp"].includes(photo.type) || photo.size > 1024 * 1024) {
                input.value = "";
                showToast("Choose a JPG, PNG, or WEBP review photo up to 1 MB.", "error");
                return;
            }
            if (!window.confirm("Replace the photo on this review?")) {
                input.value = "";
                return;
            }

            try {
                const imageData = await new Promise((resolve, reject) => {
                    const reader = new FileReader();
                    reader.addEventListener("load", () => {
                        if (typeof reader.result === "string") {
                            resolve(reader.result);
                        } else {
                            reject(new Error("Could not read the selected review photo."));
                        }
                    });
                    reader.addEventListener("error", () => reject(new Error("Could not read the selected review photo.")));
                    reader.readAsDataURL(photo);
                });
                const result = await apiRequest(`/api/reviews/${encodeURIComponent(reviewId)}/image`, {
                    method: "PUT",
                    body: JSON.stringify({ imageData })
                });
                if (!result.review?.id) {
                    throw new Error("The server did not confirm the review photo replacement.");
                }
                reviews = reviews.map(item => item.id === reviewId ? result.review : item);
                renderReviews();
                showToast(result.message || "Review photo replaced successfully.");
            } catch (error) {
                console.error("Could not replace the review photo.", error);
                showToast(error.message || "Could not replace the review photo.", "error");
            } finally {
                input.value = "";
            }
        }

        // ==========================================
        // VENDOR DASHBOARD (OmniVendor)
        // ==========================================
        function toggleProductModal(open) {
            document.getElementById("productModal").classList.toggle("hidden", !open);
        }

        async function handleSaveProduct(e) {
            e.preventDefault();
            if (!currentUser || currentUser.role !== "Vendor") {
                showToast("Only signed-in vendors can post products.", "error");
                return;
            }

            const name = document.getElementById("prodName").value.trim();
            const price = parseFloat(document.getElementById("prodPrice").value);
            const category = document.getElementById("prodCategory").value;
            const stock = Number(document.getElementById("prodStock").value);
            const stockUnit = document.getElementById("prodStockUnit").value;
            const imageFile = document.getElementById("prodImageFile").files[0];
            let imageData = "";

            if (!Number.isFinite(price) || price < 0 ||
                !Number.isFinite(stock) || stock < 0 ||
                (stockUnit === "piece" && !Number.isInteger(stock)) ||
                Math.abs(stock * 100 - Math.round(stock * 100)) > 1e-8) {
                showToast("Enter a valid price and stock quantity. Piece stock must be a whole number; kilo stock allows up to 2 decimals.", "error");
                return;
            }

            if (imageFile) {
                const allowedImageTypes = ["image/jpeg", "image/png", "image/webp", "image/gif"];
                if (!allowedImageTypes.includes(imageFile.type)) {
                    showToast("Choose a JPG, PNG, WEBP, or GIF product picture.", "error");
                    return;
                }
                if (imageFile.size > 1024 * 1024) {
                    showToast("Product pictures must be 1 MB or smaller.", "error");
                    return;
                }

                try {
                    imageData = await new Promise((resolve, reject) => {
                        const reader = new FileReader();
                        reader.addEventListener("load", () => {
                            if (typeof reader.result === "string") {
                                resolve(reader.result);
                            } else {
                                reject(new Error("Image file did not produce a readable result."));
                            }
                        });
                        reader.addEventListener("error", () => reject(new Error("Could not read the selected image.")));
                        reader.readAsDataURL(imageFile);
                    });
                } catch (error) {
                    console.error("Could not read product picture.", error);
                    showToast("Could not read the selected product picture.", "error");
                    return;
                }
            }

            try {
                const result = await apiRequest("/api/products", {
                    method: "POST",
                    body: JSON.stringify({
                        productName: name,
                        price,
                        category,
                        stock,
                        stockUnit,
                        imageData
                    })
                });
                if (!result.product?.id) {
                    throw new Error("The server did not return the saved product.");
                }
                products.unshift(result.product);
                saveData();
            } catch (error) {
                console.error("Could not save product.", error);
                showToast(error.message || "Could not save the product.", "error");
                return;
            }
            toggleProductModal(false);
            e.target.reset();
            showToast("Product added");
            renderAll();
        }

        async function toggleStock(prodId) {
            const product = products.find(item => item.id === prodId);
            if (!product || !isProductInCurrentVendorBusiness(product)) {
                showToast("You can only change stock for products in your business.", "error");
                return;
            }
            const nextAvailability = !product.inStock;
            if (!window.confirm(
                `Are you sure you want to mark "${product.name}" as ${nextAvailability ? "available" : "unavailable"}?`
            )) {
                return;
            }
            try {
                const result = await apiRequest(`/api/products/${encodeURIComponent(prodId)}`, {
                    method: "PUT",
                    body: JSON.stringify({
                        productName: product.name,
                        price: product.price,
                        category: product.category,
                        stock: getProductStock(product) ?? 0,
                        stockUnit: product.stockUnit || "piece",
                        imageData: product.imageData || "",
                        inStock: nextAvailability
                    })
                });
                products = products.map(item => item.id === prodId ? result.product : item);
                saveData();
                renderAll();
            } catch (error) {
                console.error("Could not update product availability.", error);
                showToast(error.message || "Could not update product availability.", "error");
            }
        }

        async function updateProductStock(prodId) {
            const product = products.find(item => item.id === prodId);
            if (!product || !isProductInCurrentVendorBusiness(product)) {
                showToast("You can only change stock for products in your business.", "error");
                return;
            }

            const input = window.prompt(
                `Set available stock in ${getStockUnitLabel(product.stockUnit)}:`,
                String(getProductStock(product) ?? 0)
            );
            if (input === null) {
                return;
            }
            const stock = Number(input);
            if (!Number.isFinite(stock) || stock < 0 ||
                Math.abs(stock * 100 - Math.round(stock * 100)) > 1e-8 ||
                (product.stockUnit !== "kg" && !Number.isInteger(stock))) {
                showToast("Enter a non-negative stock amount with up to 2 decimals. Piece stock must be a whole number.", "error");
                return;
            }
            if (!window.confirm(
                `Are you sure you want to set "${product.name}" stock to ${formatQuantity(stock)} ${getStockUnitLabel(product.stockUnit)}?`
            )) {
                return;
            }

            try {
                const result = await apiRequest(`/api/products/${encodeURIComponent(prodId)}`, {
                    method: "PUT",
                    body: JSON.stringify({
                        productName: product.name,
                        price: product.price,
                        category: product.category,
                        stock,
                        stockUnit: product.stockUnit || "piece",
                        imageData: product.imageData || "",
                        inStock: stock > 0
                    })
                });
                products = products.map(item => item.id === prodId ? result.product : item);
                saveData();
                renderAll();
            } catch (error) {
                console.error("Could not update product stock.", error);
                showToast(error.message || "Could not update product stock.", "error");
            }
        }

        async function deleteProduct(prodId) {
            const product = products.find(item => item.id === prodId);
            if (!product || !isProductInCurrentVendorBusiness(product)) {
                showToast("You can only delete products in your business.", "error");
                return;
            }
            if (!await showConfirmation({
                title: "Delete Product?",
                message: `Are you sure you want to archive "${product.name}"? It will be removed from the product listings but kept in the database.`,
                confirmLabel: "Delete Product",
                danger: true
            })) {
                return;
            }
            try {
                await apiRequest(`/api/products/${encodeURIComponent(prodId)}`, { method: "DELETE" });
                products = products.filter(item => item.id !== prodId);
                saveData();
                renderAll();
                showToast("Product deleted");
            } catch (error) {
                console.error("Could not delete product.", error);
                showToast(error.message || "Could not delete product.", "error");
            }
        }

        function handleVendorProductAction(select, prodId) {
            const action = select.value;
            select.value = "";

            if (action === "stock") {
                updateProductStock(prodId);
            } else if (action === "availability") {
                toggleStock(prodId);
            } else if (action === "delete") {
                deleteProduct(prodId);
            }
        }

        function updateVendorProductPhoto(prodId) {
            const product = products.find(item => item.id === prodId);
            if (!product || !isProductInCurrentVendorBusiness(product)) {
                showToast("You can only update photos for products in your business.", "error");
                return;
            }

            const input = document.getElementById("vendorProductImageInput");
            input.dataset.productId = prodId;
            input.value = "";
            input.click();
        }

        async function handleVendorProductPhotoUpdate(event) {
            const input = event.currentTarget;
            const imageFile = input.files[0];
            const prodId = input.dataset.productId;
            input.value = "";
            delete input.dataset.productId;
            if (!imageFile) {
                return;
            }

            const product = products.find(item => item.id === prodId);
            if (!product || !isProductInCurrentVendorBusiness(product)) {
                showToast("You can only update photos for products in your business.", "error");
                return;
            }

            const allowedImageTypes = ["image/jpeg", "image/png", "image/webp", "image/gif"];
            if (!allowedImageTypes.includes(imageFile.type)) {
                showToast("Choose a JPG, PNG, WEBP, or GIF product picture.", "error");
                return;
            }
            if (imageFile.size > 1024 * 1024) {
                showToast("Product pictures must be 1 MB or smaller.", "error");
                return;
            }
            if (!window.confirm(`Are you sure you want to update the photo for "${product.name}"?`)) {
                return;
            }

            try {
                const imageData = await new Promise((resolve, reject) => {
                    const reader = new FileReader();
                    reader.addEventListener("load", () => {
                        if (typeof reader.result === "string") {
                            resolve(reader.result);
                        } else {
                            reject(new Error("Image file did not produce a readable result."));
                        }
                    });
                    reader.addEventListener("error", () => reject(new Error("Could not read the selected image.")));
                    reader.readAsDataURL(imageFile);
                });
                const result = await apiRequest(`/api/products/${encodeURIComponent(prodId)}`, {
                    method: "PUT",
                    body: JSON.stringify({
                        productName: product.name,
                        price: product.price,
                        category: product.category,
                        stock: getProductStock(product) ?? 0,
                        stockUnit: product.stockUnit || "piece",
                        imageData,
                        inStock: product.inStock
                    })
                });
                if (!result.product?.id) {
                    throw new Error("The server did not confirm the product picture update.");
                }
                products = products.map(item => item.id === prodId ? result.product : item);
                saveData();
                renderAll();
                showToast("Product picture updated.");
            } catch (error) {
                console.error("Could not update product picture.", error);
                showToast(error.message || "Could not update the product picture.", "error");
            }
        }

        function renderVendorDashboard() {
            document.getElementById("vendorDashboardStoreName").textContent =
                currentUser?.role === "Vendor" && currentUser.stallName
                    ? currentUser.stallName
                    : "Store name not set";
            const vendorProducts = currentUser
                ? products.filter(isProductInCurrentVendorBusiness)
                : [];
            const vendorOrders = currentUser
                ? orders.filter(isOrderInCurrentVendorBusiness)
                : [];

            // Metrics
            document.getElementById("vendorMetricTotalProducts").textContent = vendorProducts.length;
            const active = vendorOrders.filter(o => o.orderStatus !== 'Delivered');
            document.getElementById("vendorMetricActiveOrders").textContent = active.length;
            const rev = vendorOrders.reduce((sum, order) =>
                sum + getOrderItemsForCurrentVendorBusiness(order)
                    .reduce((itemTotal, item) => itemTotal + (item.price * item.quantity), 0), 0);
            document.getElementById("vendorMetricRevenue").textContent = `₱${rev.toFixed(2)}`;

            // Inventory Table
            const table = document.getElementById("vendorProductsTable");
            table.innerHTML = vendorProducts.map(p => {
                const stock = getProductStock(p);
                const isAvailable = p.inStock && (stock === null || stock > 0);
                return `
                <tr>
                    <td class="p-2.5 font-semibold text-slate-800">
                        <div class="flex items-center gap-2">
                            <div class="relative h-10 w-10 shrink-0">
                                ${p.imageData
                                    ? `<img src="${p.imageData}" alt="Product photo" class="h-10 w-10 rounded-lg object-cover">`
                                    : `<div class="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-400"><i class="fa-solid fa-image" aria-hidden="true"></i></div>`}
                                <button type="button" onclick="updateVendorProductPhoto('${p.id}')"
                                    aria-label="Update product photo" title="Update product photo"
                                    class="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-sage-600 text-white shadow hover:bg-sage-700">
                                    <i class="fa-solid fa-pen text-[9px]" aria-hidden="true"></i>
                                </button>
                            </div>
                            <span>${p.name}</span>
                        </div>
                    </td>
                    <td class="p-2.5 font-bold text-spink-600">₱${p.price.toFixed(2)} / ${getStockUnitLabel(p.stockUnit)}</td>
                    <td class="p-2.5">
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${isAvailable ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}">
                            ${stock === null ? 'Stock not set' : `${formatQuantity(stock)} ${getStockUnitLabel(p.stockUnit)} · ${isAvailable ? 'In Stock' : 'Out'}`}
                        </span>
                    </td>
                    <td class="p-2.5 text-right">
                        <select aria-label="Actions for product" onchange="handleVendorProductAction(this, '${p.id}')"
                            class="max-w-40 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-sage-500">
                            <option value="" selected>Actions</option>
                            <option value="stock">Add / Set Stock</option>
                            <option value="availability">${isAvailable ? 'Mark Unavailable' : 'Mark Available'}</option>
                            <option value="delete">Delete Product</option>
                        </select>
                    </td>
                </tr>
                `;
            }).join('');

            // Incoming Orders Pipeline
            const pipeline = document.getElementById("vendorOrdersPipeline");
            if (vendorOrders.length === 0) {
                pipeline.innerHTML = `<p class="text-xs text-slate-400">No orders received yet.</p>`;
                return;
            }

            pipeline.innerHTML = vendorOrders.map(o => {
                const businessItems = getOrderItemsForCurrentVendorBusiness(o);
                const businessSubtotal = businessItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
                const vendorHasPacked = (o.packedBy || []).includes(currentUser.id);
                const statusBadgeClass = o.orderStatus === 'Unsuccessful Delivery'
                    ? 'bg-rose-100 text-rose-700'
                    : 'bg-amber-100 text-amber-700';
                const returnRequestCards = businessItems
                    .filter(item => item.returnRequest)
                    .map(item => {
                        const request = item.returnRequest;
                        const proofPhoto = /^data:image\/(?:jpeg|png|webp);base64,/.test(request.proofImageData || "")
                            ? `<a href="${request.proofImageData}" target="_blank" rel="noopener noreferrer"
                                aria-label="Open product return photo proof for ${escapeHTML(item.name)}">
                                <img src="${request.proofImageData}" alt="Product return proof"
                                    class="mt-2 h-24 w-24 rounded-lg border border-slate-200 object-cover">
                            </a>`
                            : `<p class="mt-2 text-xs text-rose-700">Product photo proof is unavailable.</p>`;
                        const reviewActions = request.status === 'Pending Vendor Approval'
                            ? `<div class="mt-2 flex gap-2">
                                <button type="button" onclick="updateVendorProductReturnRequest('${o.id}', '${item.productId}', 'Approved')"
                                    class="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700">
                                    Approve return
                                </button>
                                <button type="button" onclick="updateVendorProductReturnRequest('${o.id}', '${item.productId}', 'Declined')"
                                    class="rounded-lg bg-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-300">
                                    Decline
                                </button>
                            </div>`
                            : request.status === 'Approved'
                                ? `<p class="mt-2 text-xs font-semibold text-emerald-700">Approved. Customer will return the product directly to your vendor location.</p>`
                                : `<p class="mt-2 text-xs font-semibold text-slate-600">Return request declined.</p>`;
                        return `
                            <div class="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs">
                                <p class="font-bold text-rose-800">Return request: ${escapeHTML(item.name)} • ${request.status}</p>
                                <p class="mt-1 text-slate-700">Customer's reason: ${escapeHTML(request.reason)}</p>
                                ${proofPhoto}
                                ${reviewActions}
                            </div>
                        `;
                    }).join("");
                return `
                <div class="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                    <div class="flex justify-between items-center text-xs">
                        <span class="font-extrabold text-slate-800">${o.id} • ${o.customerName}</span>
                        <span class="px-2 py-0.5 rounded-full font-bold ${statusBadgeClass}">${o.orderStatus}</span>
                    </div>
                    <p class="text-xs text-slate-500">Address: ${o.address}</p>
                    <div class="text-xs text-slate-600">
                        ${businessItems.map(i => `${i.name} (${formatQuantity(i.quantity)} ${getStockUnitLabel(i.stockUnit)})`).join(', ')}
                    </div>
                    ${returnRequestCards}
                    ${o.orderStatus === 'Unsuccessful Delivery'
                        ? `<p role="status" class="rounded-lg bg-rose-50 p-3 text-xs font-semibold text-rose-800">${getDeliveryFailureNotification('Vendor', o)}</p>`
                        : ""}
                    ${o.unsuccessfulDeliveryReport
                        ? `<p role="status" class="rounded-lg bg-rose-50 p-3 text-xs font-semibold text-rose-800">
                            Customer reports not receiving this order. Report: ${escapeHTML(o.unsuccessfulDeliveryReport.reason)}
                        </p>`
                        : ""}
                    <div class="flex justify-between items-center pt-2">
                        <span class="font-bold text-spink-600 text-sm">Business items: ₱${businessSubtotal.toFixed(2)}</span>
                        ${o.orderStatus === 'Pending' && !vendorHasPacked ? `
                            <button onclick="updateOrderStatus('${o.id}', 'Packed')" class="px-3 py-1 bg-sage-600 text-white text-xs font-bold rounded-lg hover:bg-sage-700">
                                Pack Order
                            </button>
                        ` : o.orderStatus === 'Pending' ? `
                            <span class="text-xs text-amber-700 font-bold">Your items are packed; waiting for other vendors.</span>
                        ` : o.orderStatus === 'Unsuccessful Delivery' ? `
                            <span class="text-xs font-bold text-rose-700">Return to seller required</span>
                        ` : `<span class="text-xs text-emerald-600 font-bold"><i class="fa-solid fa-check"></i> Ready for Rider Pickup</span>`}
                    </div>
                </div>
            `;
            }).join('');
        }

        async function updateOrderStatus(orderId, status, deliveryProof = null) {
            const order = orders.find(item => item.id === orderId);
            if (currentUser?.role === "Vendor" && (!order || !isOrderInCurrentVendorBusiness(order))) {
                showToast("You can only update orders containing products from your business.", "error");
                return;
            }
            if (!order?.databaseId) {
                showToast("This order is not connected to the database. Refresh the page and try again.", "error");
                return;
            }
            try {
                const result = await apiRequest(`/api/orders/${encodeURIComponent(order.databaseId)}/status`, {
                    method: "PUT",
                    body: JSON.stringify({
                        status,
                        ...(deliveryProof ? { deliveryProof } : {})
                    })
                });
                if (!result.order?.databaseId) {
                    throw new Error("The server did not confirm the order update.");
                }
                orders = orders.map(item => item.id === orderId ? result.order : item);
                if (status === "Delivered") {
                    riderDeliveryProofFiles.delete(order.databaseId);
                }
                const waitingForOtherVendors =
                    status === "Packed" && result.order.orderStatus === "Pending";
                showToast(status === "Unsuccessful Delivery"
                    ? getDeliveryFailureNotification("Rider", result.order)
                    : waitingForOtherVendors
                        ? `Your items in ${orderId} are packed; waiting for other vendors.`
                        : `Order ${orderId} status changed to ${result.order.orderStatus}.`);
                renderAll();
            } catch (error) {
                console.error("Could not update order status in MongoDB.", error);
                showToast(error.message || "Could not update the order status.", "error");
            }
        }

        async function updateVendorProductReturnRequest(orderId, productId, status) {
            const order = orders.find(item => item.id === orderId);
            const product = order && getOrderItemsForCurrentVendorBusiness(order)
                .find(item => item.productId === productId);
            if (currentUser?.role !== "Vendor" || !order?.databaseId ||
                !product?.returnRequest || product.returnRequest.status !== "Pending Vendor Approval" ||
                !["Approved", "Declined"].includes(status)) {
                showToast("This return request is not available for your vendor account.", "error");
                return;
            }
            if (status === "Declined" && !window.confirm("Decline this customer's product return request?")) {
                return;
            }

            try {
                const result = await apiRequest(
                    `/api/orders/${encodeURIComponent(order.databaseId)}/items/${encodeURIComponent(productId)}/return-request`,
                    {
                        method: "PUT",
                        body: JSON.stringify({ status })
                    }
                );
                if (!result.order?.databaseId) {
                    throw new Error("The server did not confirm the return request decision.");
                }
                orders = orders.map(item =>
                    item.databaseId === result.order.databaseId ? result.order : item
                );
                renderAll();
                showToast(result.message || `Return request ${status.toLowerCase()}.`);
            } catch (error) {
                console.error("Could not review product return request.", error);
                showToast(error.message || "Could not review this product return request.", "error");
            }
        }

        // ==========================================
        // RIDER DASHBOARD (SwiftCourier)
        // ==========================================
        function updateRiderLocation() {
            const status = document.getElementById("riderLocationStatus");
            const button = document.getElementById("riderLocationButton");
            const mapLink = document.getElementById("riderLocationMapLink");
            if (!currentUser || currentUser.role !== "Rider") {
                showToast("Log in as a rider to view your location.", "error");
                return;
            }
            if (!navigator.geolocation) {
                status.textContent = "Location is not supported by this browser.";
                showToast("Your browser does not support location access.", "error");
                return;
            }
            if (riderLocationRequestPending) {
                return;
            }

            const requestingRiderId = currentUser.id;
            riderLocationRequestPending = true;
            button.disabled = true;
            button.classList.add("opacity-60", "cursor-not-allowed");
            status.textContent = "Getting your current location...";
            mapLink.classList.add("hidden");
            navigator.geolocation.getCurrentPosition(
                position => {
                    riderCurrentLocation = {
                        latitude: position.coords.latitude,
                        longitude: position.coords.longitude,
                        capturedAt: new Date()
                    };
                    if (currentUser?.id !== requestingRiderId || currentUser.role !== "Rider") {
                        riderCurrentLocation = null;
                        riderLocationRequestPending = false;
                        button.disabled = false;
                        button.classList.remove("opacity-60", "cursor-not-allowed");
                        return;
                    }
                    status.textContent = `Location: ${riderCurrentLocation.latitude.toFixed(5)}, ${riderCurrentLocation.longitude.toFixed(5)} • Updated ${riderCurrentLocation.capturedAt.toLocaleTimeString()}`;
                    mapLink.href = `https://www.google.com/maps?q=${riderCurrentLocation.latitude},${riderCurrentLocation.longitude}`;
                    mapLink.classList.remove("hidden");
                    riderLocationRequestPending = false;
                    button.disabled = false;
                    button.classList.remove("opacity-60", "cursor-not-allowed");
                    renderRiderDashboard();
                },
                error => {
                    riderLocationRequestPending = false;
                    button.disabled = false;
                    button.classList.remove("opacity-60", "cursor-not-allowed");
                    if (currentUser?.id !== requestingRiderId || currentUser.role !== "Rider") {
                        return;
                    }
                    status.textContent = error.code === 1
                        ? "Location permission was denied. Allow location access in your browser settings, then try again."
                        : error.code === 2
                            ? "Your current location is unavailable. Check your device location settings and try again."
                            : "Location request timed out. Please try again.";
                    showToast(status.textContent, "error");
                },
                { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
            );
        }

        function isAssignedToCurrentRider(order) {
            return Boolean(currentUser && (
                order.courierId === currentUser.id ||
                (!order.courierId && order.courierName === currentUser.name)
            ));
        }

        async function acceptRiderDelivery(orderId) {
            if (!currentUser || currentUser.role !== "Rider" || !isRiderDuty) {
                showToast("Go online as a rider before accepting a delivery.", "error");
                return;
            }
            if (!riderCurrentLocation) {
                showToast("Get your current location before accepting a delivery.", "error");
                return;
            }

            const order = orders.find(item => item.id === orderId);
            if (!order?.databaseId || order.orderStatus !== "Packed" ||
                order.courierName !== "Unassigned" || order.courierId ||
                (order.declinedBy || []).includes(currentUser.id)) {
                showToast("This delivery is no longer available to accept.", "error");
                renderAll();
                return;
            }

            try {
                const result = await apiRequest(`/api/orders/${encodeURIComponent(order.databaseId)}/accept`, {
                    method: "PUT"
                });
                if (!result.order?.databaseId) {
                    throw new Error("The server did not confirm the delivery assignment.");
                }
                orders = orders.map(item => item.id === orderId ? result.order : item);
                showToast(`Delivery ${orderId} accepted.`);
                renderAll();
            } catch (error) {
                console.error("Could not accept delivery in MongoDB.", error);
                showToast(error.message || "Could not accept this delivery.", "error");
            }
        }

        async function declineRiderDelivery(orderId) {
            if (!currentUser || currentUser.role !== "Rider" || !isRiderDuty) {
                showToast("Go online as a rider before responding to delivery offers.", "error");
                return;
            }
            const order = orders.find(item => item.id === orderId);
            if (!order?.databaseId || order.orderStatus !== "Packed" ||
                order.courierName !== "Unassigned" || order.courierId) {
                showToast("This delivery is no longer available to decline.", "error");
                renderAll();
                return;
            }

            try {
                await apiRequest(`/api/orders/${encodeURIComponent(order.databaseId)}/decline`, {
                    method: "PUT"
                });
                orders = orders.filter(item => item.id !== orderId);
                showToast(`Delivery ${orderId} declined.`);
                renderAll();
            } catch (error) {
                console.error("Could not decline delivery in MongoDB.", error);
                showToast(error.message || "Could not decline this delivery.", "error");
            }
        }

        async function updateRiderDeliveryStatus(orderId, status) {
            const order = orders.find(item => item.id === orderId);
            const validTransition = (status === "Out for Delivery" && order?.orderStatus === "Packed") ||
                ((status === "Delivered" || status === "Unsuccessful Delivery") &&
                    order?.orderStatus === "Out for Delivery");
            if (!currentUser || currentUser.role !== "Rider" || !order ||
                !isAssignedToCurrentRider(order) || !validTransition) {
                showToast("This delivery cannot be updated by your rider account.", "error");
                renderAll();
                return;
            }
            if (status === "Unsuccessful Delivery" &&
                !window.confirm("Mark this delivery unsuccessful? The order must be returned to the seller.")) {
                return;
            }
            if (status !== "Delivered") {
                await updateOrderStatus(orderId, status);
                return;
            }

            const proof = riderDeliveryProofFiles.get(order.databaseId);
            if (!proof) {
                showToast("Choose a delivery photo before marking this order delivered.", "error");
                return;
            }
            if (!["image/jpeg", "image/png", "image/webp"].includes(proof.file.type) ||
                proof.file.size > 1024 * 1024 || typeof proof.imageData !== "string") {
                showToast("Choose a JPG, PNG, or WEBP delivery photo up to 1 MB.", "error");
                riderDeliveryProofFiles.delete(order.databaseId);
                renderRiderDashboard();
                return;
            }

            await updateOrderStatus(orderId, status, proof.imageData);
        }

        async function replaceCompletedRiderDeliveryProof(orderDatabaseId) {
            const order = orders.find(item =>
                item.databaseId === orderDatabaseId &&
                item.orderStatus === "Delivered"
            );
            const proof = riderDeliveryProofFiles.get(orderDatabaseId);
            if (!currentUser || currentUser.role !== "Rider" || !order || !isAssignedToCurrentRider(order)) {
                showToast("Only the assigned rider can replace proof for this delivered order.", "error");
                return;
            }
            if (!proof) {
                showToast("Choose a replacement delivery photo first.", "error");
                return;
            }
            if (!["image/jpeg", "image/png", "image/webp"].includes(proof.file.type) ||
                proof.file.size > 1024 * 1024 || typeof proof.imageData !== "string") {
                riderDeliveryProofFiles.delete(orderDatabaseId);
                renderRiderDashboard();
                showToast("Choose a JPG, PNG, or WEBP delivery photo up to 1 MB.", "error");
                return;
            }

            try {
                const result = await apiRequest(`/api/orders/${encodeURIComponent(orderDatabaseId)}/delivery-proof`, {
                    method: "PUT",
                    body: JSON.stringify({ proofImageData: proof.imageData })
                });
                if (!result.order?.databaseId) {
                    throw new Error("The server did not confirm the replacement delivery proof.");
                }
                orders = orders.map(item =>
                    item.databaseId === result.order.databaseId ? result.order : item
                );
                riderDeliveryProofFiles.delete(orderDatabaseId);
                renderAll();
                showToast(result.message || "Delivery proof photo replaced successfully.");
            } catch (error) {
                console.error("Could not replace the completed delivery proof.", error);
                showToast(error.message || "Could not replace the delivery proof photo.", "error");
            }
        }

        async function handleRiderDeliveryProofSelection(input) {
            const orderId = input.dataset.orderId;
            const replacementMode = input.dataset.replaceMode === "true";
            const photo = input.files?.[0];
            const status = document.getElementById(`deliveryProofStatus-${orderId}`);
            const preview = document.getElementById(`deliveryProofPreview-${orderId}`);
            if (!photo) {
                riderDeliveryProofFiles.delete(orderId);
                preview?.replaceChildren();
                if (status) {
                    status.textContent = replacementMode
                        ? "Choose a replacement photo for this delivered order."
                        : "Choose a photo before marking delivered.";
                }
                return;
            }

            if (!["image/jpeg", "image/png", "image/webp"].includes(photo.type) || photo.size > 1024 * 1024) {
                riderDeliveryProofFiles.delete(orderId);
                input.value = "";
                preview?.replaceChildren();
                if (status) {
                    status.textContent = "Choose a JPG, PNG, or WEBP photo up to 1 MB.";
                }
                showToast("Choose a JPG, PNG, or WEBP delivery photo up to 1 MB.", "error");
                return;
            }

            if (status) {
                status.textContent = "Loading delivery photo preview...";
            }
            try {
                const imageData = await new Promise((resolve, reject) => {
                    const reader = new FileReader();
                    reader.addEventListener("load", () => {
                        if (typeof reader.result === "string") {
                            resolve(reader.result);
                        } else {
                            reject(new Error("The selected delivery photo could not be read."));
                        }
                    });
                    reader.addEventListener("error", () => reject(new Error("Could not read the selected delivery photo.")));
                    reader.readAsDataURL(photo);
                });
                if (input.files?.[0] !== photo) {
                    return;
                }
                riderDeliveryProofFiles.set(orderId, { file: photo, imageData });
                if (preview) {
                    const image = document.createElement("img");
                    image.src = imageData;
                    image.alt = "Selected delivery proof preview";
                    image.className = "mt-2 h-32 w-32 rounded-xl border border-slate-200 object-cover";
                    preview.replaceChildren(image);
                }
                if (status) {
                    status.textContent = replacementMode
                        ? "Replacement photo ready. Save it to replace the saved proof."
                        : "Photo preview ready. Submit it when marking the delivery delivered.";
                }
                renderRiderDashboard();
            } catch (error) {
                riderDeliveryProofFiles.delete(orderId);
                input.value = "";
                preview?.replaceChildren();
                if (status) {
                    status.textContent = "Could not load this photo. Please choose another one.";
                }
                console.error("Could not read delivery proof photo.", error);
                showToast(error.message || "Could not read the selected delivery photo.", "error");
            }
        }

        function toggleRiderDuty() {
            isRiderDuty = !isRiderDuty;
            const btn = document.getElementById("riderDutyToggleBtn");
            if (!btn) {
                return;
            }
            if (isRiderDuty) {
                btn.className = "px-4 py-2 rounded-xl text-sm font-bold bg-emerald-500 text-white shadow";
                btn.textContent = "🟢 Online & Available";
            } else {
                btn.className = "px-4 py-2 rounded-xl text-sm font-bold bg-slate-400 text-white shadow";
                btn.textContent = "⚪ Offline";
            }
            renderRiderDashboard();
        }

        function renderRiderDashboard() {
            const assigned = orders.filter(o =>
                isAssignedToCurrentRider(o) &&
                ['Packed', 'Out for Delivery', 'Unsuccessful Delivery'].includes(o.orderStatus)
            );
            const available = isRiderDuty && currentUser?.role === "Rider"
                ? orders.filter(o =>
                    o.orderStatus === "Packed" &&
                    o.courierName === "Unassigned" &&
                    !(o.declinedBy || []).includes(currentUser.id)
                )
                : [];
            const completed = orders.filter(o =>
                o.orderStatus === "Delivered" && isAssignedToCurrentRider(o)
            );
            const codTotal = completed.reduce((sum, o) => sum + (o.paymentMethod === 'Cash on Delivery' ? o.totalAmount : 0), 0);
            const riderOrders = orders.filter(isAssignedToCurrentRider);
            const reportCount = riderOrders.filter(o => o.unsuccessfulDeliveryReport).length;
            const ratings = completed
                .map(o => Number(o.courierReview?.rating))
                .filter(rating => Number.isInteger(rating) && rating >= 1 && rating <= 5);
            const averageRating = ratings.length
                ? (ratings.reduce((total, rating) => total + rating, 0) / ratings.length).toFixed(1)
                : "—";

            document.getElementById("riderMetricAssigned").textContent = assigned.length + available.length;
            document.getElementById("riderMetricCompleted").textContent = completed.length;
            document.getElementById("riderMetricCOD").textContent = `₱${codTotal.toFixed(2)}`;
            document.getElementById("riderMetricRating").textContent = ratings.length ? `${averageRating} / 5` : "—";
            document.getElementById("riderMetricReports").textContent = reportCount;

            const queue = document.getElementById("riderDeliveriesQueue");
            if (queue && assigned.length === 0 && available.length === 0) {
                queue.innerHTML = `<p class="col-span-full text-center text-slate-400 py-6">No delivery jobs currently in queue.</p>`;
            } else if (queue) {
                queue.innerHTML = [
                ...available.map(o => `
                <div class="glass-card p-4 rounded-2xl border border-emerald-200 space-y-3">
                    <div class="flex justify-between items-center text-xs">
                        <span class="font-extrabold text-emerald-700">${o.id}</span>
                        <span class="px-2 py-0.5 rounded-full font-bold bg-emerald-100 text-emerald-700">Available</span>
                    </div>
                    <div>
                        <p class="font-bold text-sm text-slate-800">${o.customerName}</p>
                        <p class="text-xs text-slate-500"><i class="fa-solid fa-location-dot text-rose-500"></i> ${o.address}</p>
                    </div>
                    <div class="flex flex-wrap justify-between items-center gap-2 text-xs pt-2 border-t border-slate-100">
                        <span class="font-extrabold text-slate-700">Collect COD: ₱${o.totalAmount.toFixed(2)}</span>
                        <div class="flex gap-2">
                            <button onclick="declineRiderDelivery('${o.id}')" class="px-3 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-xl transition">
                                Decline
                            </button>
                            <button onclick="acceptRiderDelivery('${o.id}')" ${riderCurrentLocation ? "" : "disabled"}
                                class="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold rounded-xl transition">
                                Accept Delivery
                            </button>
                        </div>
                    </div>
                    ${riderCurrentLocation ? "" : `<p class="text-xs text-amber-700">Get your current location before accepting.</p>`}
                </div>
            `),
                ...assigned.map(o => {
                const selectedProof = riderDeliveryProofFiles.get(o.databaseId);
                const unsuccessful = o.orderStatus === 'Unsuccessful Delivery';
                    return `
                <div class="glass-card p-4 rounded-2xl border border-slate-200 space-y-3">
                    <div class="flex justify-between items-center text-xs">
                        <span class="font-extrabold text-blue-600">${o.id}</span>
                    <span class="px-2 py-0.5 rounded-full font-bold ${unsuccessful ? 'bg-rose-100 text-rose-700' : 'bg-blue-100 text-blue-700'}">${o.orderStatus}</span>
                    </div>
                    <div>
                        <p class="font-bold text-sm text-slate-800">${o.customerName}</p>
                        <p class="text-xs text-slate-500"><i class="fa-solid fa-location-dot text-rose-500"></i> ${o.address}</p>
                        ${o.pickupAt ? `<p class="text-xs text-slate-600 mt-1">Pickup: ${formatOrderDateTime(o.pickupAt)}</p>` : ""}
                        ${o.estimatedDeliveryAt ? `<p class="text-xs font-semibold text-emerald-700 mt-1">Estimated arrival: ${formatOrderDateTime(o.estimatedDeliveryAt)}</p>` : ""}
                    </div>
                ${unsuccessful
                    ? `<p role="status" class="rounded-lg bg-rose-50 p-3 text-xs font-semibold text-rose-800">${getDeliveryFailureNotification('Rider', o)}</p>`
                    : ""}
                    ${o.orderStatus === 'Out for Delivery' ? `
                        <div class="space-y-2 border-t border-slate-100 pt-3">
                            <label for="deliveryProof-${o.databaseId}" class="block text-xs font-bold text-slate-700">Successful delivery photo proof <span class="text-rose-600">(required)</span></label>
                            <input id="deliveryProof-${o.databaseId}" data-order-id="${o.databaseId}" type="file"
                                accept="image/jpeg,image/png,image/webp" capture="environment"
                                onchange="handleRiderDeliveryProofSelection(this)"
                                class="block w-full text-xs text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-emerald-50 file:px-3 file:py-2 file:font-bold file:text-emerald-700">
                            <div id="deliveryProofPreview-${o.databaseId}">
                                ${selectedProof ? `<img src="${selectedProof.imageData}" alt="Selected delivery proof preview" class="mt-2 h-32 w-32 rounded-xl border border-slate-200 object-cover">` : ""}
                            </div>
                            <p id="deliveryProofStatus-${o.databaseId}" aria-live="polite" class="text-xs ${selectedProof ? "text-emerald-700" : "text-slate-500"}">
                                ${selectedProof ? "Photo preview ready. Submit it when marking the delivery delivered." : "Choose a JPG, PNG, or WEBP photo up to 1 MB."}
                            </p>
                        </div>
                    ` : ""}
                    <div class="flex justify-between items-center gap-2 text-xs pt-2 border-t border-slate-100">
                        <span class="font-extrabold text-slate-700">${unsuccessful ? "COD pending return" : "Collect COD"}: ₱${o.totalAmount.toFixed(2)}</span>
                        ${o.orderStatus === 'Packed' ? `
                            <button onclick="updateRiderDeliveryStatus('${o.id}', 'Out for Delivery')" class="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl transition">
                                Start Delivery
                            </button>
                        ` : o.orderStatus === 'Out for Delivery' ? `
                            <div class="flex flex-wrap gap-2">
                                <button onclick="updateRiderDeliveryStatus('${o.id}', 'Unsuccessful Delivery')"
                                    class="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl transition">
                                    Mark Unsuccessful
                                </button>
                                <button onclick="updateRiderDeliveryStatus('${o.id}', 'Delivered')"
                                    class="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl transition">
                                    Mark Delivered with Proof
                                </button>
                            </div>
                        ` : `
                            <span class="text-right font-bold text-rose-700">Return order to seller</span>
                        `}
                    </div>
                </div>
            `;
                })
                ].join("");
            }

            const completedList = document.getElementById("riderCompletedDeliveries");
            if (!completedList) {
                return;
            }
            if (completed.length === 0) {
                completedList.innerHTML = `<p class="col-span-full text-center text-slate-400 py-6">No completed deliveries yet.</p>`;
                return;
            }

            const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, character => ({
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#39;"
            })[character]);
            completedList.innerHTML = completed
                .slice()
                .sort((a, b) => new Date(b.deliveryConfirmedAt || 0) - new Date(a.deliveryConfirmedAt || 0))
                .map(order => {
                    const confirmedAt = order.deliveryConfirmedAt
                        ? new Date(order.deliveryConfirmedAt).toLocaleString()
                        : "Confirmation time unavailable";
                    const selectedProof = riderDeliveryProofFiles.get(order.databaseId);
                    const items = (order.items || []).map(item =>
                        `<li>${escapeHTML(item.name)} × ${formatQuantity(Number(item.quantity) || 0)} ${getStockUnitLabel(item.stockUnit)}</li>`
                    ).join("");
                    const photos = (Array.isArray(order.deliveryProof) ? order.deliveryProof : [])
                        .filter(photo => /^data:image\/(?:jpeg|png|webp);base64,/.test(photo.imageData || ""))
                        .map((photo, index) => `
                            <a href="${photo.imageData}" target="_blank" rel="noopener noreferrer"
                                aria-label="Open delivery photo ${index + 1} for order ${escapeHTML(order.id)}">
                                <img src="${photo.imageData}" alt="Delivery proof ${index + 1}"
                                    class="h-24 w-24 rounded-lg border border-slate-200 object-cover">
                            </a>
                        `).join("");
                    return `
                        <div class="space-y-2">
                        ${order.unsuccessfulDeliveryReport
                            ? `<p role="status" class="rounded-lg bg-rose-50 p-3 text-xs font-semibold text-rose-800">
                                Customer reports not receiving order ${escapeHTML(order.id)} after it was marked delivered.
                                Report: ${escapeHTML(order.unsuccessfulDeliveryReport.reason)}
                            </p>`
                            : ""}
                        <details class="glass-card rounded-2xl border border-emerald-200 p-4">
                            <summary class="cursor-pointer list-none">
                                <div class="flex items-start justify-between gap-3">
                                    <div>
                                        <p class="font-extrabold text-emerald-700">Order ${escapeHTML(order.id)}</p>
                                        <p class="mt-1 text-sm text-slate-700">${escapeHTML(order.customerName)}</p>
                                        <p class="mt-1 text-xs text-slate-500">Delivered ${escapeHTML(confirmedAt)}</p>
                                    </div>
                                    <span class="shrink-0 rounded-full bg-emerald-100 px-2 py-1 text-xs font-bold text-emerald-700">Delivered · View details</span>
                                </div>
                            </summary>
                            <div class="mt-4 space-y-3 border-t border-slate-100 pt-4 text-sm">
                                <p><span class="font-semibold">Address:</span> ${escapeHTML(order.address)}</p>
                                <p><span class="font-semibold">Payment:</span> ${escapeHTML(order.paymentMethod)}</p>
                                <p><span class="font-semibold">Total:</span> ₱${(Number(order.totalAmount) || 0).toFixed(2)}</p>
                                ${order.courierReview ? `<p><span class="font-semibold">Customer rider rating:</span> ${order.courierReview.rating}/5${order.courierReview.comment ? ` — ${escapeHTML(order.courierReview.comment)}` : ""}</p>` : ""}
                                ${items ? `<div><p class="font-semibold">Items:</p><ul class="mt-1 list-inside list-disc text-slate-600">${items}</ul></div>` : ""}
                                ${photos ? `<div><p class="font-semibold">Delivery photos (click to open):</p><div class="mt-2 flex flex-wrap gap-2">${photos}</div></div>` : `<p class="text-xs text-slate-500">No delivery photos are available for this order.</p>`}
                                <div class="space-y-2 border-t border-slate-100 pt-3">
                                    <label for="deliveryProof-${order.databaseId}" class="block text-xs font-bold text-slate-700">Replace delivery proof photo</label>
                                    <input id="deliveryProof-${order.databaseId}" data-order-id="${order.databaseId}" data-replace-mode="true"
                                        type="file" accept="image/jpeg,image/png,image/webp" capture="environment"
                                        onchange="handleRiderDeliveryProofSelection(this)"
                                        class="block w-full text-xs text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-emerald-50 file:px-3 file:py-2 file:font-bold file:text-emerald-700">
                                    <div id="deliveryProofPreview-${order.databaseId}">
                                        ${selectedProof ? `<img src="${selectedProof.imageData}" alt="Replacement delivery proof preview" class="mt-2 h-32 w-32 rounded-xl border border-slate-200 object-cover">` : ""}
                                    </div>
                                    <p id="deliveryProofStatus-${order.databaseId}" aria-live="polite" class="text-xs ${selectedProof ? "text-emerald-700" : "text-slate-500"}">
                                        ${selectedProof ? "Replacement photo ready. Save it to replace the saved proof." : "Choose a JPG, PNG, or WEBP photo up to 1 MB."}
                                    </p>
                                    <button type="button" onclick="replaceCompletedRiderDeliveryProof('${order.databaseId}')"
                                        class="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700">
                                        Save replacement proof
                                    </button>
                                </div>
                            </div>
                        </details>
                        </div>
                    `;
                }).join("");
        }

        // Render All Views
        function renderAll() {
            const page = document.body.dataset.appPage;
            if (page === "products") {
                renderCustomerProducts();
                updateCartUI();
                renderReviews();
            } else if (page === "customer") {
                renderCustomerOrderLists();
            } else if (page === "reviews") {
                renderReviews();
            } else if (page === "payment") {
                renderPaymentPage();
            } else if (page === "vendor") {
                renderVendorDashboard();
            } else if (page === "rider" || page === "delivery") {
                renderRiderDashboard();
            } else if (page === "admin") {
                void loadAdminDashboard();
            }
        }

        // ==========================================
        // INITIALIZATION ON LOAD
        // ==========================================
        window.addEventListener("load", async () => {
            const savedSession = sessionStorage.getItem("atudtaSession");
            const authToken = sessionStorage.getItem("atudtaAuthToken");
            if (savedSession && !authToken) {
                sessionStorage.removeItem("atudtaSession");
                window.location.replace("login.html");
                return;
            }
            if (savedSession) {
                currentUser = users.find(user => user.id === savedSession || user.email === savedSession) || null;
                if (currentUser) {
                    cart = loadCartForUser(currentUser);
                }
            }

            const page = document.body.dataset.appPage;
            const publicPages = ["login", "signup"];
            const rolePageAllowed = {
                Customer: ["customer", "products", "payment", "reviews"],
                Vendor: ["vendor"],
                Rider: ["rider", "delivery"],
                Admin: ["admin"]
            };

            if (!currentUser) {
                if (!publicPages.includes(page)) {
                    window.location.replace("login.html");
                    return;
                }
                renderAuthHeaderButtons();
                return;
            }
            if (!Object.hasOwn(rolePages, currentUser.role)) {
                sessionStorage.removeItem("atudtaSession");
                window.location.replace("login.html");
                return;
            }
            if (publicPages.includes(page)) {
                window.location.replace(rolePages[currentUser.role]);
                return;
            }
            if (!rolePageAllowed[currentUser.role]?.includes(page)) {
                window.location.replace(rolePages[currentUser.role]);
                return;
            }

            document.querySelectorAll(".userName").forEach(el => { el.textContent = currentUser.name; });
            document.getElementById("headerUserLabel").textContent =
                `${currentUser.name} (${currentUser.role}) - ${currentUser.barangay || "Polangui"}`;
            renderAuthHeaderButtons();
            if (currentUser.role === "Vendor") {
                await loadVendorAgreementStatus();
            }
            if (page === "admin") {
                await loadAdminDashboard();
                return;
            }
            try {
                await loadProductsFromDatabase();
            } catch (error) {
                console.error("Could not load products from MongoDB.", error);
                showToast(error.message || "Could not load products from MongoDB.", "error");
            }
            try {
                await loadOrdersFromDatabase();
            } catch (error) {
                orders = [];
                console.error("Could not load orders from MongoDB.", error);
                showToast(error.message || "Could not load orders from MongoDB.", "error");
            }
            if (currentUser.role === "Customer") {
                try {
                    await loadReviewsFromDatabase();
                } catch (error) {
                    reviews = [];
                    console.error("Could not load reviews from MongoDB.", error);
                    showToast(error.message || "Could not load reviews from MongoDB.", "error");
                }
            }
            let orderRefreshErrorShown = false;
            window.setInterval(async () => {
                if (document.hidden || !["customer", "vendor", "rider", "delivery"].includes(page)) {
                    return;
                }
                try {
                    const previousOrders = orders;
                    await loadOrdersFromDatabase();
                    notifyNewDeliveryFailures(previousOrders);
                    notifyNewCustomerNonReceiptReports(previousOrders);
                    notifyNewProductReturnRequests(previousOrders);
                    orderRefreshErrorShown = false;
                    renderAll();
                } catch (error) {
                    console.error("Could not refresh orders from MongoDB.", error);
                    if (!orderRefreshErrorShown) {
                        showToast(error.message || "Could not refresh orders from MongoDB.", "error");
                        orderRefreshErrorShown = true;
                    }
                }
            }, 15000);
            if (page === "reviews") {
                const params = new URLSearchParams(window.location.search);
                const productId = params.get("product") || sessionStorage.getItem("atudtaReviewProductId");
                const orderId = params.get("order") || sessionStorage.getItem("atudtaReviewOrderId") || "";
                sessionStorage.removeItem("atudtaReviewProductId");
                sessionStorage.removeItem("atudtaReviewOrderId");
                if (productId) {
                    openProductDetails(productId, orderId);
                } else {
                    showToast("Choose a product to view its reviews.", "error");
                    window.location.replace("products.html");
                    return;
                }
            }
            renderAll();
        });