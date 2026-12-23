import { Router } from "express";
import { createChatController, getChatController, validateChatSubmission } from "../controllers/chat.controller.js";
import { authenticate } from "../middleware/auth.middleware.js";
import { chatRateLimit } from "../middleware/chatRateLimit.middleware.js";

export const chatRouter = Router({ mergeParams: true });

chatRouter.get("/", getChatController);
chatRouter.post("/", authenticate, validateChatSubmission, chatRateLimit, createChatController);
