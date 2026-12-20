import { Router } from 'express';
import { RatesController } from '../controllers/ratesController.js';

const router = Router();

// @public FX rate conversion lookup
router.get('/convert', RatesController.convert);
// @public FX rate table lookup
router.get('/', RatesController.getRates);

export default router;
