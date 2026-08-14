from fastapi import FastAPI

app = FastAPI()


@app.get("/")
def home():
    return {"message": "RAG backend is running"}


@app.get("/documents")
def get_documents():
    return {
        "documents": []
    }