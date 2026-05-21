require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const Incident = require('./models/Incident');

const app = express();
const PORT = process.env.PORT || 5000;

// Local JSON Database Fallback setup
let localIncidents = [];
const DB_FILE = path.join(__dirname, 'incidents.json');

const loadLocalIncidents = () => {
  try {
    if (fs.existsSync(DB_FILE)) {
      const data = fs.readFileSync(DB_FILE, 'utf8');
      localIncidents = JSON.parse(data);
    } else {
      localIncidents = [];
    }
  } catch (err) {
    console.error('Failed to load local incidents:', err);
    localIncidents = [];
  }
};

const saveLocalIncidents = () => {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(localIncidents, null, 2));
  } catch (err) {
    console.error('Failed to save local incidents:', err);
  }
};

// Load initial local data
loadLocalIncidents();

// Middleware
app.use(cors());
app.use(express.json());

// MongoDB Connection with timeout and fallback
if (process.env.MONGODB_URI) {
  mongoose.connect(process.env.MONGODB_URI, {
    serverSelectionTimeoutMS: 4000 // Quick timeout to fall back immediately
  })
  .then(() => console.log('✅ Connected to MongoDB (Using MONGODB_URI)'))
  .catch(err => {
    console.error('❌ MongoDB Connection Error. Falling back to local JSON database.', err.message);
  });
} else {
  console.log('⚠️ No MONGODB_URI found in environment. Falling back to local JSON database.');
}

// Routes

// Trigger a new SOS (Used by Mobile App)
app.post('/api/sos/trigger', async (req, res) => {
  try {
    const { impactForce, location, severity } = req.body;
    
    // Validate required fields
    if (!impactForce || !location) {
      return res.status(400).json({ error: 'Missing required data (impactForce or location)' });
    }

    // Ensure location has latitude and longitude
    const latitude = location.latitude ?? location.lat;
    const longitude = location.longitude ?? location.lng;

    if (latitude === undefined || longitude === undefined) {
      return res.status(400).json({ error: 'Location must include latitude and longitude' });
    }
    
    // Calculate severity if not provided but impactForce is
    let calculatedSeverity = severity;
    if (!calculatedSeverity) {
       if (impactForce > 4.0) calculatedSeverity = 'high';
       else if (impactForce > 2.0) calculatedSeverity = 'medium';
       else calculatedSeverity = 'low';
    }

    const incidentData = {
      impactForce,
      location: {
        latitude,
        longitude
      },
      severity: calculatedSeverity,
      status: 'pending',
      timestamp: new Date(),
      vehicleId: req.body.vehicleId || 'V-001'
    };

    // Check Mongoose Connection Status
    if (mongoose.connection.readyState === 1) {
      const newIncident = new Incident(incidentData);
      await newIncident.save();
      console.log('🚨 SOS TRIGGERED (MongoDB):', newIncident);
      res.status(201).json({ message: 'SOS alert received (MongoDB)', incident: newIncident });
    } else {
      // Local JSON File storage
      const newIncident = {
        _id: 'local_' + Math.random().toString(36).substr(2, 9),
        ...incidentData
      };
      localIncidents.push(newIncident);
      saveLocalIncidents();
      console.log('🚨 SOS TRIGGERED (Local JSON):', newIncident);
      res.status(201).json({ message: 'SOS alert received (stored locally)', incident: newIncident });
    }
  } catch (error) {
    console.error('Error triggering SOS:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get all incidents (Used by Dashboard)
app.get('/api/incidents', async (req, res) => {
  try {
    if (mongoose.connection.readyState === 1) {
      const incidents = await Incident.find().sort({ timestamp: -1 });
      res.status(200).json(incidents);
    } else {
      // Return sorted local JSON database
      const sorted = [...localIncidents].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
      res.status(200).json(sorted);
    }
  } catch (error) {
    console.error('Error fetching incidents:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Update incident status (e.g., from Dashboard)
app.patch('/api/incidents/:id', async (req, res) => {
  try {
    const { status } = req.body;
    
    if (mongoose.connection.readyState === 1) {
      const updatedIncident = await Incident.findByIdAndUpdate(
        req.params.id,
        { status },
        { new: true }
      );
      res.status(200).json(updatedIncident);
    } else {
      // Local JSON File update
      const incidentIndex = localIncidents.findIndex(inc => inc._id === req.params.id);
      if (incidentIndex !== -1) {
        localIncidents[incidentIndex].status = status;
        saveLocalIncidents();
        res.status(200).json(localIncidents[incidentIndex]);
      } else {
        res.status(404).json({ error: 'Incident not found' });
      }
    }
  } catch (error) {
    console.error('Error updating incident:', error);
    res.status(500).json({ error: 'Error updating incident' });
  }
});

// Delete an incident
app.delete('/api/incidents/:id', async (req, res) => {
  try {
    if (mongoose.connection.readyState === 1) {
      await Incident.findByIdAndDelete(req.params.id);
      res.status(200).json({ message: 'Incident removed successfully' });
    } else {
      // Local JSON File delete
      const incidentIndex = localIncidents.findIndex(inc => inc._id === req.params.id);
      if (incidentIndex !== -1) {
        localIncidents.splice(incidentIndex, 1);
        saveLocalIncidents();
        res.status(200).json({ message: 'Incident removed successfully' });
      } else {
        res.status(404).json({ error: 'Incident not found' });
      }
    }
  } catch (error) {
    console.error('Error deleting incident:', error);
    res.status(500).json({ error: 'Error deleting incident' });
  }
});

app.listen(PORT, () => {
  console.log(`🚀 RoadSoS Backend running on http://localhost:${PORT}`);
});
