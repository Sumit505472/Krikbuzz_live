import { Router } from "express";
import {
  loginController,
  profileController,
  signupController,
} from "../controllers/auth.controller.js";
import { authenticate } from "../middleware/auth.middleware.js";

export const authRouter = Router();

authRouter.post("/signup", signupController);
authRouter.post("/login", loginController);
authRouter.get("/me", authenticate, profileController);
