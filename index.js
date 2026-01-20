const express = require("express");
const cors = require("cors");
require("dotenv").config();
const { MongoClient, ServerApiVersion, ObjectId } = require("mongodb");
const admin = require("firebase-admin");

const app = express();
const port = process.env.PORT || 5000;

// Initialize Firebase Admin
const decoded = Buffer.from(
  process.env.FIREBASE_SERVICE_KEY,
  "base64"
).toString("utf8");
const serviceAccount = JSON.parse(decoded);

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

// Middleware
app.use(cors());
app.use(express.json());

// Verify Firebase Token
const VerifyFirebaseToken = async (req, res, next) => {
  const token = req.headers.authorization;
  if (!token)
    return res.status(401).send({ message: "Forbidden: No token provided" });

  const tok = token.split(" ")[1];
  if (!tok)
    return res.status(401).send({ message: "Forbidden: Invalid token format" });

  try {
    const decodedToken = await admin.auth().verifyIdToken(tok);
    req.user = decodedToken;
    next();
  } catch (error) {
    console.error("Firebase verification failed:", error);
    res.status(401).send({ message: "Unauthorized: Invalid token" });
  }
};

// MongoDB connection
const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.1rbama4.mongodb.net/?retryWrites=true&w=majority`;
const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
});

async function run() {
  try {
    await client.connect();
    console.log("MongoDB connected");

    const ProductCollection = client
      .db("Krishi-Link")
      .collection("All-Crops-Details");

    // Test route
    app.get("/", (req, res) => res.send("Backend server running"));

    // Get all products
    app.get("/allproducts", async (req, res) => {
      try {
        const result = await ProductCollection.find().toArray();
        res.send(result);
      } catch (error) {
        console.error(error);
        res.status(500).send({ message: "Failed to fetch products" });
      }
    });

    // Get a single product by ID
    app.get("/allproducts/:id", async (req, res) => {
      try {
        const { id } = req.params;
        if (!ObjectId.isValid(id))
          return res.status(400).send({ success: false, message: "Invalid product ID" });

        const product = await ProductCollection.findOne({ _id: new ObjectId(id) });
        if (!product)
          return res.status(404).send({ success: false, message: "Product not found" });

        res.send({ success: true, product });
      } catch (error) {
        console.error(error);
        res.status(500).send({ success: false, message: "Internal Server Error" });
      }
    });

    // Get products of a specific user
    app.get("/myproducts", async (req, res) => {
      try {
        const userEmail = req.query.email;
        if (!userEmail)
          return res.status(400).send({ message: "Email is required" });

        const result = await ProductCollection.find({ ownerEmail: userEmail }).toArray();
        res.send(result);
      } catch (error) {
        console.error(error);
        res.status(500).send({ message: "Internal Server Error" });
      }
    });

    // Add new product
    app.post("/allproducts", VerifyFirebaseToken, async (req, res) => {
      try {
        const newProduct = {
          ...req.body,
          ownerEmail: req.user.email,
          postedDate: new Date(),
          interest: [],
        };
        const result = await ProductCollection.insertOne(newProduct);
        res.send({ success: true, insertedId: result.insertedId });
      } catch (error) {
        console.error(error);
        res.status(500).send({ message: "Failed to add product" });
      }
    });

    // Delete a product
    app.delete("/allproducts/:id", VerifyFirebaseToken, async (req, res) => {
      try {
        const { id } = req.params;
        if (!ObjectId.isValid(id))
          return res.status(400).send({ success: false, message: "Invalid product ID" });

        const crop = await ProductCollection.findOne({ _id: new ObjectId(id) });
        if (!crop)
          return res.status(404).send({ success: false, message: "Crop not found" });

        if (crop.ownerEmail !== req.user.email)
          return res.status(403).send({ success: false, message: "You cannot delete this crop" });

        await ProductCollection.deleteOne({ _id: new ObjectId(id) });
        res.send({ success: true, message: "Crop deleted successfully" });
      } catch (error) {
        console.error("Delete crop error:", error);
        res.status(500).send({ success: false, message: "Internal Server Error" });
      }
    });

    // Update a product
    app.put("/allproducts/:id", VerifyFirebaseToken, async (req, res) => {
      try {
        const { id } = req.params;
        const updates = req.body;

        if (!ObjectId.isValid(id))
          return res.status(400).send({ success: false, message: "Invalid product ID" });

        const crop = await ProductCollection.findOne({ _id: new ObjectId(id) });
        if (!crop) return res.status(404).send({ success: false, message: "Crop not found" });

        if (crop.ownerEmail !== req.user.email)
          return res.status(403).send({ success: false, message: "You cannot edit this crop" });

        await ProductCollection.updateOne({ _id: new ObjectId(id) }, { $set: updates });
        res.send({ success: true, message: "Crop updated successfully" });
      } catch (error) {
        console.error(error);
        res.status(500).send({ success: false, message: "Internal Server Error" });
      }
    });

    // Add or update interest
    app.patch("/allproducts/:id/interest", async (req, res) => {
      try {
        const { id } = req.params;
        const { buyerName, buyerEmail, quantity, message, interestId, status } = req.body;

        if (!ObjectId.isValid(id))
          return res.status(400).send({ message: "Invalid product ID" });

        // Accept/Reject interest
        if (interestId && status) {
          const result = await ProductCollection.updateOne(
            { _id: new ObjectId(id), "interest._id": new ObjectId(interestId) },
            { $set: { "interest.$.status": status } }
          );
          if (result.matchedCount === 0)
            return res.status(404).send({ message: "Interest not found" });
          return res.send({ success: true, message: "Interest updated" });
        }

        // Add new interest
        if (!buyerName || !buyerEmail || !quantity || !message)
          return res.status(400).send({ message: "All fields are required" });

        const interestData = {
          _id: new ObjectId(),
          buyerName,
          buyerEmail,
          quantity: Number(quantity),
          message,
          status: "pending",
          createdAt: new Date(),
        };

        const result = await ProductCollection.updateOne(
          { _id: new ObjectId(id) },
          { $push: { interest: interestData } }
        );

        if (result.matchedCount === 0)
          return res.status(404).send({ message: "Crop not found" });

        res.send({ success: true, message: "Interest added", interest: interestData });
      } catch (error) {
        console.error(error);
        res.status(500).send({ message: "Internal Server Error" });
      }
    });

    // Start server
    app.listen(port, () => console.log(`Server running on port ${port}`));
  } catch (error) {
    console.error("Failed to connect to MongoDB:", error);
  }
}

run().catch(console.error);
