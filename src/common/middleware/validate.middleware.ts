import { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";

function sendValidationError(res: Response, error: z.ZodError): void {
    // formErrors come from whole-object checks (e.g. "provide at least one field")
    const { formErrors, fieldErrors } = z.flattenError(error);
    res.status(400).json({
        success: false,
        error:{message: formErrors[0] ?? "Invalid request",details:fieldErrors}
    });
}

export function validateBody(schema: z.ZodType){
    return (req: Request,res: Response, next: NextFunction): void => {
        const result = schema.safeParse(req.body);
        if(!result.success){
            sendValidationError(res, result.error);
            return;
        }
        req.body = result.data;
        //look at this
        next();
    };
}

// Express 5 makes req.query and req.params read-only, so the parsed (coerced,
// defaulted) values go on res.locals.query / res.locals.params instead.
export function validateQuery(schema: z.ZodType){
    return (req: Request, res: Response, next: NextFunction): void => {
        const result = schema.safeParse(req.query);
        if(!result.success){
            sendValidationError(res, result.error);
            return;
        }
        res.locals.query = result.data;
        next();
    };
}

export function validateParams(schema: z.ZodType){
    return (req: Request, res: Response, next: NextFunction): void => {
        const result = schema.safeParse(req.params);
        if(!result.success){
            sendValidationError(res, result.error);
            return;
        }
        res.locals.params = result.data;
        next();
    };
}
