import type { Request } from "express";
import {
  documentStorageKeyFor,
  singleDocumentUpload,
  type SingleDocumentUpload,
} from "../../lib/single-document-upload.js";

export type ReceiptUpload = SingleDocumentUpload;

export type ReceiptUploadRequest = Request & {
  receiptUpload?: ReceiptUpload;
};

export const parseReceiptUpload = singleDocumentUpload<ReceiptUploadRequest>({
  fieldNames: ["receipt", "document"],
  noun: "receipt",
  attach: (req, upload) => {
    req.receiptUpload = upload;
  },
});

export const receiptStorageKeyFor = documentStorageKeyFor;
