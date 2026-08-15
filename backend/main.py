from fastapi import FastAPI
from pydantic import BaseModel
from sqlalchemy import text
from backend.database import engine

app = FastAPI()


class DocumentCreate(BaseModel):
    title: str


@app.get("/")
def home():
    return {"message": "RAG backend is running"}


@app.get("/documents")
def get_documents():
    return {
        "documents": []
    }


@app.post("/documents")
def create_document(document: DocumentCreate):
    return {
        "message": "Document received",
        "document": document
    }