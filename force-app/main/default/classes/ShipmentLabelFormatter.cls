public with sharing class ShipmentLabelFormatter {
    public static String format(String shipmentName, String city) {
        return ('SHIP ' + shipmentName + ' -> ' + city).toUpperCase();
    }
}
