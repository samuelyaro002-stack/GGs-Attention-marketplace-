import { Router, type IRouter } from "express";
import analyticsRouter from "./analytics";
import authRouter from "./auth";
import healthRouter from "./health";
import marketplaceRouter from "./marketplace";
import celoRewardPoolRouter from "./celo-reward-pool";
import profilesRouter from "./profiles";
import proofsRouter from "./proofs";
import reviewsRouter from "./reviews";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(profilesRouter);
router.use(proofsRouter);
router.use(reviewsRouter);
router.use(analyticsRouter);
router.use(marketplaceRouter);
router.use(celoRewardPoolRouter);

export default router;
