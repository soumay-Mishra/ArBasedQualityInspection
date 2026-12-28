from typing import List, Optional
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from backend.app.core.database import get_db
from backend.app.models.product import Product, InspectionFeature, CADRevision, VerificationStatus, FeatureType
from backend.app.schemas.product import (
    ProductCreate,
    ProductUpdate,
    ProductResponse,
    InspectionFeatureCreate,
    InspectionFeatureResponse
)

router = APIRouter(prefix="/products", tags=["Product & CAD Repository"])

@router.get("", response_model=List[ProductResponse])
def list_products(
    category: Optional[str] = None,
    status: Optional[VerificationStatus] = None,
    search: Optional[str] = None,
    db: Session = Depends(get_db)
):
    query = db.query(Product)
    if category:
        query = query.filter(Product.category == category)
    if status:
        query = query.filter(Product.verification_status == status)
    if search:
        query = query.filter(
            (Product.product_code.ilike(f"%{search}%")) | (Product.name.ilike(f"%{search}%"))
        )
    return query.all()

@router.post("", response_model=ProductResponse)
def create_product(product_in: ProductCreate, db: Session = Depends(get_db)):
    existing = db.query(Product).filter(Product.product_code == product_in.product_code).first()
    if existing:
        raise HTTPException(status_code=400, detail=f"Product code '{product_in.product_code}' already exists.")
    
    product = Product(
        product_code=product_in.product_code,
        name=product_in.name,
        category=product_in.category,
        description=product_in.description,
        verification_status=VerificationStatus.UNVERIFIED
    )
    db.add(product)
    db.commit()
    db.refresh(product)
    return product

@router.get("/{product_code}", response_model=ProductResponse)
def get_product(product_code: str, db: Session = Depends(get_db)):
    product = db.query(Product).filter(Product.product_code == product_code).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found.")
    return product

@router.put("/{product_code}", response_model=ProductResponse)
def update_product(product_code: str, update_in: ProductUpdate, db: Session = Depends(get_db)):
    product = db.query(Product).filter(Product.product_code == product_code).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found.")
    
    if update_in.name is not None:
        product.name = update_in.name
    if update_in.category is not None:
        product.category = update_in.category
    if update_in.description is not None:
        product.description = update_in.description
    if update_in.verification_status is not None:
        product.verification_status = update_in.verification_status
        if update_in.verification_status == VerificationStatus.VERIFIED:
            product.verified_by = update_in.verified_by or "Lead Quality Engineer"
            product.verified_at = datetime.utcnow()

    db.commit()
    db.refresh(product)
    return product

@router.post("/{product_code}/features", response_model=InspectionFeatureResponse)
def add_inspection_feature(
    product_code: str,
    feature_in: InspectionFeatureCreate,
    db: Session = Depends(get_db)
):
    product = db.query(Product).filter(Product.product_code == product_code).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found.")
    
    feature = InspectionFeature(
        product_id=product.id,
        feature_name=feature_in.feature_name,
        feature_type=feature_in.feature_type,
        nominal_value_mm=feature_in.nominal_value_mm,
        upper_tolerance_mm=feature_in.upper_tolerance_mm,
        lower_tolerance_mm=feature_in.lower_tolerance_mm,
        cad_datum=feature_in.cad_datum,
        cad_anchor_point=feature_in.cad_anchor_point,
        direction_vector=feature_in.direction_vector,
        is_critical=feature_in.is_critical
    )
    db.add(feature)
    db.commit()
    db.refresh(feature)
    return feature
