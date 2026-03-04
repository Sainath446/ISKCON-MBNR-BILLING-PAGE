const express = require("express");
const mysql = require("mysql2/promise");
const cors = require("cors");
const multer = require("multer");
const path = require("path");

const app = express();

app.use(cors());
app.use(express.json());


/* ==============================
   MYSQL CONNECTION
============================== */

const pool = mysql.createPool({
  host: "localhost",
  user: "root",
  password: "",
  database: "inventory_db",
  waitForConnections: true,
  connectionLimit: 10
});


/* ==============================
   IMAGE UPLOAD CONFIG
============================== */

const storage = multer.diskStorage({

  destination: function (req, file, cb) {
    cb(null, "../Frontend/Images");
  },

  filename: function (req, file, cb) {
    cb(null, Date.now() + path.extname(file.originalname));
  }

});

const upload = multer({ storage: storage });



/* ==============================
   GET PRODUCTS
============================== */

app.get("/products", async (req, res) => {

  try {

    const [rows] = await pool.query(
      "SELECT * FROM products ORDER BY id DESC"
    );

    res.json(rows);

  } catch (err) {

    res.status(500).json({ error: err.message });

  }

});


/* ==============================
   ADD PRODUCT
============================== */

app.post("/products", upload.single("image"), async (req, res) => {

  try {

    const { name, price, quantity } = req.body;

    const image = req.file ? req.file.filename : null;

    await pool.query(
      "INSERT INTO products (name, price, quantity, image) VALUES (?, ?, ?, ?)",
      [name, price, quantity, image]
    );

    res.json({ message: "Product added successfully" });

  }

  catch (err) {

    res.status(500).json({ error: err.message });

  }

});


/* ==============================
   UPDATE PRODUCT
============================== */

app.put("/products/:id", upload.single("image"), async (req, res) => {

  try {

    const id = req.params.id;

    const { name, price, quantity } = req.body;

    let image = req.file ? req.file.filename : null;

    if (image) {

      await pool.query(
        "UPDATE products SET name=?, price=?, quantity=?, image=? WHERE id=?",
        [name, price, quantity, image, id]
      );

    } else {

      await pool.query(
        "UPDATE products SET name=?, price=?, quantity=? WHERE id=?",
        [name, price, quantity, id]
      );

    }

    res.json({ message: "Product updated successfully" });

  }

  catch (err) {

    res.status(500).json({ error: err.message });

  }

});


/* ==============================
   DELETE PRODUCT
============================== */

app.delete("/products/:id", async (req, res) => {

  try {

    const id = req.params.id;

    await pool.query(
      "DELETE FROM order_items WHERE product_id=?",
      [id]
    );

    await pool.query(
      "DELETE FROM products WHERE id=?",
      [id]
    );

    res.json({ message: "Product deleted successfully" });

  }

  catch (err) {

    res.status(500).json({ error: err.message });

  }

});



/* ==============================
   CREATE ORDER
============================== */

app.post("/orders", async (req, res) => {

  const connection = await pool.getConnection();

  try {

    const { customer, items, payment_method } = req.body;

    await connection.beginTransaction();

    /* CUSTOMER */

    const [customerResult] = await connection.query(
      "INSERT INTO customers (name, phone, dob) VALUES (?, ?, ?)",
      [customer.name, customer.phone, customer.dob]
    );

    const customerId = customerResult.insertId;


    /* CALCULATE TOTAL */

    let totalAmount = 0;

    items.forEach(item => {
      totalAmount += item.price * item.quantity;
    });


    /* INSERT ORDER */

    const [orderResult] = await connection.query(
      `INSERT INTO orders
       (customer_id, total_amount, payment_method, order_date)
       VALUES (?, ?, ?, NOW())`,
      [customerId, totalAmount, payment_method]
    );

    const orderId = orderResult.insertId;


    /* INSERT ORDER ITEMS */

    for (let item of items) {

      await connection.query(
        `INSERT INTO order_items
         (order_id, product_id, quantity, price)
         VALUES (?, ?, ?, ?)`,
        [orderId, item.id, item.quantity, item.price]
      );


      /* UPDATE STOCK */

      await connection.query(
        `UPDATE products
         SET quantity = quantity - ?
         WHERE id = ?`,
        [item.quantity, item.id]
      );


      /* STOCK LOG */

      await connection.query(
        `INSERT INTO stock_logs
         (product_id, product_name, quantity_changed, action_type)
         VALUES (?, ?, ?, ?)`,
        [item.id, item.name, -item.quantity, "SALE"]
      );

    }

    await connection.commit();


    res.json({
      message: "Order created successfully",
      order_id: orderId,
      total_amount: totalAmount
    });

  }

  catch (err) {

    await connection.rollback();

    res.status(500).json({ error: err.message });

  }

  finally {

    connection.release();

  }

});



/* ==============================
   ORDER HISTORY
============================== */

app.get("/history", async (req, res) => {

  try {

    const [rows] = await pool.query(

      `SELECT 
        orders.order_id,
        customers.name,
        customers.phone,
        customers.dob,
        orders.total_amount,
        orders.payment_method,
        orders.order_date
      FROM orders
      LEFT JOIN customers
      ON orders.customer_id = customers.id
      ORDER BY orders.order_date DESC`

    );

    res.json(rows);

  }

  catch (err) {

    res.status(500).json({ error: err.message });

  }

});



/* ==============================
   STOCK HISTORY
============================== */

app.get("/stock-logs", async (req, res) => {

  try {

    const [rows] = await pool.query(
      "SELECT * FROM stock_logs ORDER BY action_date DESC"
    );

    res.json(rows);

  }

  catch (err) {

    res.status(500).json({ error: err.message });

  }

});


/* ==============================
   RESTOCK PRODUCT
============================== */

app.post("/restock", async (req, res) => {

  try {

    const { product_id, quantity } = req.body;

    const [product] = await pool.query(
      "SELECT * FROM products WHERE id=?",
      [product_id]
    );

    if (product.length === 0) {

      return res.status(404).json({ error: "Product not found" });

    }

    await pool.query(
      "UPDATE products SET quantity = quantity + ? WHERE id=?",
      [quantity, product_id]
    );

    await pool.query(
      `INSERT INTO stock_logs
       (product_id, product_name, quantity_changed, action_type)
       VALUES (?, ?, ?, ?)`,
      [product_id, product[0].name, quantity, "RESTOCK"]
    );

    res.json({ message: "Stock restocked successfully" });

  }

  catch (err) {

    res.status(500).json({ error: err.message });

  }

});



/* ==============================
   START SERVER
============================== */

const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});