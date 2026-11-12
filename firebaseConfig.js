// src/firebaseConfig.ts
import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getDatabase } from "firebase/database";
import { getFirestore } from "firebase/firestore";

const firebaseConfig = {
  apiKey: "AIzaSyAfsOuaUBOZvtK7WqW6Ce6lGnJHwjDyVZo",
  authDomain: "safepulsedb-52c0d.firebaseapp.com",
  databaseURL: "https://safepulsedb-52c0d-default-rtdb.firebaseio.com",
  projectId: "safepulsedb-52c0d",
  storageBucket: "safepulsedb-52c0d.firebasestorage.app",
  messagingSenderId: "85931283455",
  appId: "1:85931283455:web:da2fb2750a0fe81af88dca",
  measurementId: "G-TX4ZE57SL5",
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);

// Export Firestore Database
export const db = getFirestore(app);

// Export Firebase Authentication
export const auth = getAuth(app);

// Export Realtime Database (Both aliases supported)
export const rtdb = getDatabase(app);
export const realTimeDb = rtdb;

export default app;
